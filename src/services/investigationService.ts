import { AppError } from '../domain/errors';
import { assessAssumption } from '../domain/assessment';
import { GRAPH_POLICY_VERSION } from '../domain/graph';
import { SCHEMA_VERSION, type ImpactPath, type Investigation, type Page, type SuggestedAction } from '../domain/types';
import { updateVersioned } from '../ports/repository';
import { assertOwned, authorize } from './access';
import { evidenceForAssumption, loadAssumption } from './assumptionService';
import { audit } from './audit';
import { iso, type Ctx } from './context';
import { lookupNodes, runTraversal } from './graphService';
import { claim, complete, release } from './idempotency';
import { K } from './keys';
import { filteredPage } from './paging';
import { parse, schemas } from './validation';

export interface InvestigationDetail {
  investigation: Investigation;
  nodes: Record<string, { id: string; type: string; title: string; state: string | null; canonicalUrl: string | null; synthetic: boolean } | null>;
}

/**
 * Builds an investigation entirely from persisted records: deterministic assessment + deterministic
 * traversal. No AI is involved in impact calculation. Idempotent per (workspace, assumption, trigger).
 */
export async function createInvestigation(
  ctx: Ctx,
  workspaceId: string,
  input: { assumptionId: string; triggerType: Investigation['triggerType']; triggerRef: string; idempotencyKey: string }
): Promise<{ investigation: Investigation; duplicate: boolean }> {
  const assumption = await loadAssumption(ctx, workspaceId, input.assumptionId);
  const claimed = await claim<string>(ctx, 'investigation.start', `${workspaceId}:${input.idempotencyKey}`, { a: input.assumptionId, t: input.triggerType, r: input.triggerRef });
  if (!claimed.fresh) {
    if (claimed.result) {
      const existing = await ctx.repo.get<Investigation>(K.investigation(workspaceId, claimed.result));
      if (existing) return { investigation: existing, duplicate: true };
    }
    throw new AppError('DUPLICATE_REQUEST', 'This investigation request is already being processed.');
  }
  let evidence;
  let traversal;
  try {
    evidence = await evidenceForAssumption(ctx, workspaceId, assumption.id);
    traversal = await runTraversal(ctx, workspaceId, 'assumption', assumption.id, { includeInferred: true });
  } catch (error) {
    await release(ctx, claimed.storeKey);
    throw error;
  }
  const assessment = assessAssumption(evidence);

  const paths: ImpactPath[] = traversal.paths.map(p => ({
    id: p.id,
    targetNodeType: p.targetNodeType,
    targetNodeId: p.targetNodeId,
    pathNodeIds: p.pathNodeIds,
    pathRelationshipIds: p.pathRelationshipIds,
    depth: p.depth,
    impactClass: p.impactClass,
    confidenceClass: p.confidenceClass,
    explanation: p.explanation,
    reviewerDecision: null
  }));

  const questions: string[] = [];
  if (assessment.counts.unreviewed > 0) questions.push(`${assessment.counts.unreviewed} evidence item(s) are unreviewed and were not counted.`);
  if (assessment.counts.staleVerified > 0) questions.push('Some verified evidence is stale or inaccessible. Re-check the sources before relying on this assessment.');
  if (paths.length === 0) questions.push('No recorded dependency paths start at this assumption. Exposure is unknown, not absent.');
  if (paths.some(p => p.confidenceClass === 'includes_inferred')) questions.push('Some paths include inferred relationships. Review them before treating the exposure as confirmed.');
  if (traversal.truncation.truncated) questions.push(`Traversal was truncated (${traversal.truncation.reason ?? 'limit'}). Narrow the scope or raise limits within the hard caps.`);
  if (traversal.skipped.missingEndpoint > 0) questions.push(`${traversal.skipped.missingEndpoint} relationship(s) were skipped because an endpoint no longer exists.`);
  if (traversal.skipped.invalidTypePair > 0) questions.push(`${traversal.skipped.invalidTypePair} relationship(s) were skipped because their endpoint types violate policy.`);

  const suggestions: SuggestedAction[] = [];
  const seenTargets = new Set<string>();
  for (const path of paths) {
    if (suggestions.length >= 5) break;
    if (seenTargets.has(path.targetNodeId)) continue;
    seenTargets.add(path.targetNodeId);
    const node = traversal.nodes[path.targetNodeId];
    if (!node) continue;
    suggestions.push({
      id: `act_${path.id}`,
      actionType: 'create_jira_issue',
      title: `Review "${node.title}" against the changed assumption`,
      rationale: `${path.impactClass === 'confirmed_dependency' ? 'Recorded dependency path (all verified)' : 'Possible exposure (path includes inferred relationships)'} from "${assumption.title}" to this ${node.type.replace('_', ' ')}.`
    });
  }

  const now = iso(ctx);
  const id = ctx.newId('inv');
  const record: Investigation = {
    id,
    workspaceId,
    triggerType: input.triggerType,
    triggerRef: input.triggerRef,
    assumptionId: assumption.id,
    status: 'needs_review',
    graphVersion: traversal.graphVersion,
    policyVersion: traversal.policyVersion ?? GRAPH_POLICY_VERSION,
    assessmentSnapshot: assessment,
    impactPaths: paths,
    truncation: traversal.truncation,
    unresolvedQuestions: questions,
    suggestedActions: suggestions,
    reviewerDecision: null,
    createdBy: ctx.accountId,
    createdAt: now,
    updatedAt: now,
    version: 1,
    schemaVersion: SCHEMA_VERSION
  };
  await ctx.repo.put(K.investigation(workspaceId, id), record);
  await complete(ctx, claimed.storeKey, { a: input.assumptionId, t: input.triggerType, r: input.triggerRef }, id);
  await audit(ctx, {
    workspaceId,
    system: ctx.accountId === 'system',
    action: 'investigation.created',
    entityType: 'investigation',
    entityId: id,
    afterVersion: 1,
    safeMetadata: { trigger: input.triggerType, paths: paths.length, graphVersion: record.graphVersion, truncated: record.truncation.truncated }
  });
  return { investigation: record, duplicate: false };
}

export async function startInvestigation(ctx: Ctx, payload: unknown): Promise<{ investigation: Investigation; duplicate: boolean }> {
  const input = parse(schemas.investigationStart, payload);
  await authorize(ctx, input.workspaceId, 'contribute');
  return createInvestigation(ctx, input.workspaceId, input);
}

export async function listInvestigations(ctx: Ctx, payload: unknown): Promise<Page<Investigation>> {
  const input = parse(schemas.investigationList, payload);
  await authorize(ctx, input.workspaceId, 'read');
  const page = await filteredPage<Investigation>(ctx.repo, K.investigationPrefix(input.workspaceId), { cursor: input.cursor ?? null, limit: input.limit }, i => (input.status ? i.status === input.status : true));
  return { items: page.items, nextCursor: page.nextCursor };
}

export async function getInvestigation(ctx: Ctx, payload: unknown): Promise<InvestigationDetail> {
  const input = parse(schemas.investigationGet, payload);
  await authorize(ctx, input.workspaceId, 'read');
  const investigation = assertOwned(await ctx.repo.get<Investigation>(K.investigation(input.workspaceId, input.investigationId)), input.workspaceId, 'Investigation');
  const ids = [...new Set(investigation.impactPaths.flatMap(p => p.pathNodeIds))].slice(0, 200);
  const { nodes } = ids.length ? await lookupNodes(ctx, { workspaceId: input.workspaceId, ids }) : { nodes: {} };
  return { investigation, nodes };
}

export async function reviewPath(ctx: Ctx, payload: unknown): Promise<Investigation> {
  const input = parse(schemas.pathReview, payload);
  await authorize(ctx, input.workspaceId, 'review');
  assertOwned(await ctx.repo.get<Investigation>(K.investigation(input.workspaceId, input.investigationId)), input.workspaceId, 'Investigation');
  const updated = await updateVersioned<Investigation>(ctx.repo, K.investigation(input.workspaceId, input.investigationId), input.expectedVersion, current => {
    if (current.status === 'resolved' || current.status === 'dismissed') throw new AppError('CONFLICT_VERSION', 'This investigation is closed.');
    if (!current.impactPaths.some(p => p.id === input.pathId)) throw new AppError('NOT_FOUND', 'Path not found in this investigation.');
    const impactPaths = current.impactPaths.map(p => (p.id === input.pathId ? { ...p, reviewerDecision: { decision: input.decision, rationale: input.rationale, reviewer: ctx.accountId, at: iso(ctx) } } : p));
    const allDecided = impactPaths.every(p => p.reviewerDecision !== null);
    return { ...current, impactPaths, status: allDecided ? 'reviewed' : 'needs_review', updatedAt: iso(ctx), version: current.version + 1 };
  });
  await audit(ctx, { workspaceId: input.workspaceId, action: `investigation.path_${input.decision}`, entityType: 'investigation', entityId: updated.id, beforeVersion: input.expectedVersion, afterVersion: updated.version, rationale: input.rationale, safeMetadata: { pathId: input.pathId } });
  return updated;
}

export async function closeInvestigation(ctx: Ctx, payload: unknown): Promise<Investigation> {
  const input = parse(schemas.investigationClose, payload);
  await authorize(ctx, input.workspaceId, 'review');
  assertOwned(await ctx.repo.get<Investigation>(K.investigation(input.workspaceId, input.investigationId)), input.workspaceId, 'Investigation');
  const updated = await updateVersioned<Investigation>(ctx.repo, K.investigation(input.workspaceId, input.investigationId), input.expectedVersion, current => {
    if (current.status === 'resolved' || current.status === 'dismissed') throw new AppError('CONFLICT_VERSION', 'This investigation is already closed.');
    if (input.decision === 'resolved' && current.impactPaths.some(p => p.reviewerDecision === null)) {
      throw new AppError('VALIDATION_ERROR', 'Confirm or dismiss every path before resolving the investigation.');
    }
    return { ...current, status: input.decision, reviewerDecision: { decision: input.decision, rationale: input.rationale, reviewer: ctx.accountId, at: iso(ctx) }, updatedAt: iso(ctx), version: current.version + 1 };
  });
  await audit(ctx, { workspaceId: input.workspaceId, action: `investigation.${input.decision}`, entityType: 'investigation', entityId: updated.id, beforeVersion: input.expectedVersion, afterVersion: updated.version, rationale: input.rationale });
  return updated;
}


