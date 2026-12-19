import { AppError } from '../domain/errors';
import { payloadHash, sanitizeText } from '../domain/text';
import { SCHEMA_VERSION, type Intervention, type Investigation, type JiraIssuePayload, type Page, type SourceConnection } from '../domain/types';
import { listAll, updateVersioned } from '../ports/repository';
import { assertOwned, authorize } from './access';
import { audit } from './audit';
import { iso, type Ctx } from './context';
import { claim, complete } from './idempotency';
import { K } from './keys';
import { filteredPage } from './paging';
import { parse, schemas } from './validation';

export function buildPreview(payload: JiraIssuePayload): string {
  return [
    'Action: create Jira issue',
    `Target project: ${payload.projectKey}`,
    `Issue type: ${payload.issueType}`,
    `Summary: ${payload.summary}`,
    'Description:',
    payload.description
  ].join('\n');
}

export async function proposeIntervention(ctx: Ctx, payload: unknown): Promise<Intervention> {
  const input = parse(schemas.interventionPropose, payload);
  const workspace = await authorize(ctx, input.workspaceId, 'contribute');
  const investigation = assertOwned(await ctx.repo.get<Investigation>(K.investigation(input.workspaceId, input.investigationId)), input.workspaceId, 'Investigation');
  if (investigation.status === 'dismissed') throw new AppError('CONFLICT_VERSION', 'A dismissed investigation cannot produce interventions.');
  const sources = await listAll<SourceConnection>(ctx.repo, K.sourcePrefix(input.workspaceId), 100);
  if (!sources.some(s => s.provider === 'jira' && s.containerKey === input.projectKey)) {
    throw new AppError('VALIDATION_ERROR', 'The target Jira project must be connected to this workspace.');
  }
  const issuePayload: JiraIssuePayload = {
    projectKey: input.projectKey,
    issueType: input.issueType,
    summary: sanitizeText(workspace.synthetic ? "[SYNTHETIC DEMO] " + input.summary : input.summary, 255),
    description: `${input.description}\n\nRaised from ASMPT0 investigation ${investigation.id}. Approved by a person before creation.`
  };
  const id = ctx.newId('int');
  const now = iso(ctx);
  const record: Intervention = {
    id,
    workspaceId: input.workspaceId,
    investigationId: investigation.id,
    actionType: 'create_jira_issue',
    targetProvider: 'jira',
    targetRef: input.projectKey,
    proposedPayload: issuePayload,
    payloadHash: payloadHash(issuePayload),
    previewText: buildPreview(issuePayload),
    status: 'awaiting_approval',
    idempotencyKey: `int-${input.workspaceId}-${id}`,
    requestedBy: ctx.accountId,
    approvedBy: null,
    approvedAt: null,
    decisionRationale: null,
    executedBy: null,
    executedAt: null,
    resultRef: null,
    resultUrl: null,
    errorCode: null,
    attempts: 0,
    createdAt: now,
    updatedAt: now,
    version: 1,
    schemaVersion: SCHEMA_VERSION
  };
  await ctx.repo.put(K.intervention(input.workspaceId, id), record);
  await audit(ctx, { workspaceId: input.workspaceId, action: 'intervention.proposed', entityType: 'intervention', entityId: id, afterVersion: 1, safeMetadata: { target: input.projectKey, payloadHash: record.payloadHash } });
  return record;
}

export async function listInterventions(ctx: Ctx, payload: unknown): Promise<Page<Intervention>> {
  const input = parse(schemas.interventionList, payload);
  await authorize(ctx, input.workspaceId, 'read');
  const page = await filteredPage<Intervention>(ctx.repo, K.interventionPrefix(input.workspaceId), { cursor: input.cursor ?? null, limit: input.limit }, i => (input.status ? i.status === input.status : true));
  return { items: page.items, nextCursor: page.nextCursor };
}

/** Approve, reject or cancel. Approval is bound to the exact payload hash that was previewed. */
export async function decideIntervention(ctx: Ctx, payload: unknown): Promise<Intervention> {
  const input = parse(schemas.interventionDecision, payload);
  const workspace = await authorize(ctx, input.workspaceId, input.decision === 'cancel' ? 'contribute' : 'approve');
  void workspace;
  const existing = assertOwned(await ctx.repo.get<Intervention>(K.intervention(input.workspaceId, input.interventionId)), input.workspaceId, 'Intervention');
  if (input.decision === 'cancel' && existing.requestedBy !== ctx.accountId) await authorize(ctx, input.workspaceId, 'approve');
  const updated = await updateVersioned<Intervention>(ctx.repo, K.intervention(input.workspaceId, input.interventionId), input.expectedVersion, current => {
    if (current.status !== 'awaiting_approval' && !(input.decision === 'cancel' && current.status === 'approved')) {
      throw new AppError('CONFLICT_VERSION', `An intervention that is ${current.status} cannot be ${input.decision === 'approve' ? 'approved' : input.decision === 'reject' ? 'rejected' : 'cancelled'}.`);
    }
    if (payloadHash(current.proposedPayload) !== current.payloadHash) throw new AppError('CONFLICT_VERSION', 'The proposed payload no longer matches its preview.');
    const status = input.decision === 'approve' ? 'approved' : input.decision === 'reject' ? 'rejected' : 'cancelled';
    return {
      ...current,
      status,
      approvedBy: input.decision === 'approve' ? ctx.accountId : current.approvedBy,
      approvedAt: input.decision === 'approve' ? iso(ctx) : current.approvedAt,
      decisionRationale: input.rationale,
      updatedAt: iso(ctx),
      version: current.version + 1
    };
  });
  await audit(ctx, { workspaceId: input.workspaceId, action: `intervention.${updated.status}`, entityType: 'intervention', entityId: updated.id, beforeVersion: input.expectedVersion, afterVersion: updated.version, rationale: input.rationale });
  return updated;
}

/**
 * Executes an approved intervention exactly once.
 * Order: authorize -> verify approved + hash -> re-check Jira permission as the executing user ->
 * persist `executing` under a version lock -> call Jira (never auto-retried) -> persist the truthful result.
 * A failed action stays failed; "request sent" is never reported as success.
 */
export async function executeIntervention(ctx: Ctx, payload: unknown): Promise<{ intervention: Intervention; duplicatePrevented: boolean }> {
  const input = parse(schemas.interventionExecute, payload);
  await authorize(ctx, input.workspaceId, 'approve');
  const current = assertOwned(await ctx.repo.get<Intervention>(K.intervention(input.workspaceId, input.interventionId)), input.workspaceId, 'Intervention');
  if (current.status === 'succeeded') return { intervention: current, duplicatePrevented: true };
  if (current.status === 'executing') throw new AppError('DUPLICATE_REQUEST', 'This intervention is already executing.');
  if (current.status !== 'approved') throw new AppError('CONFLICT_VERSION', 'Only an approved intervention can be executed.');
  if (current.version !== input.expectedVersion) throw new AppError('CONFLICT_VERSION', 'The intervention changed. Reload it and retry.');
  if (payloadHash(current.proposedPayload) !== current.payloadHash) throw new AppError('CONFLICT_VERSION', 'The proposed payload no longer matches the approved preview.');

  // Recheck target permission as the person executing, immediately before the external call.
  let allowed: boolean;
  try {
    allowed = await ctx.ports.jira.hasProjectPermission(current.proposedPayload.projectKey, 'CREATE_ISSUES');
  } catch (error) {
    if (error instanceof AppError && error.code === 'SOURCE_ACCESS_LOST') allowed = false;
    else throw error;
  }
  if (!allowed) {
    const denied = await updateVersioned<Intervention>(ctx.repo, K.intervention(input.workspaceId, current.id), current.version, c => ({ ...c, status: 'failed', errorCode: 'FORBIDDEN', attempts: c.attempts + 1, updatedAt: iso(ctx), version: c.version + 1 }));
    await audit(ctx, { workspaceId: input.workspaceId, action: 'intervention.permission_denied', entityType: 'intervention', entityId: current.id, beforeVersion: current.version, afterVersion: denied.version, safeMetadata: { project: current.proposedPayload.projectKey } });
    throw new AppError('FORBIDDEN', 'You no longer have permission to create issues in the target project. Nothing was created.');
  }

  const claimed = await claim<string>(ctx, 'intervention.execute', current.idempotencyKey, current.proposedPayload);
  if (!claimed.fresh) {
    const latest = await ctx.repo.get<Intervention>(K.intervention(input.workspaceId, current.id));
    if (latest) return { intervention: latest, duplicatePrevented: true };
    throw new AppError('DUPLICATE_REQUEST', 'This intervention was already submitted.');
  }

  // Persist state BEFORE the external call. Only one concurrent caller can move approved -> executing.
  const executing = await updateVersioned<Intervention>(ctx.repo, K.intervention(input.workspaceId, current.id), current.version, c => {
    if (c.status !== 'approved') throw new AppError('CONFLICT_VERSION', 'The intervention is no longer approved.');
    return { ...c, status: 'executing', executedBy: ctx.accountId, executedAt: iso(ctx), attempts: c.attempts + 1, updatedAt: iso(ctx), version: c.version + 1 };
  });
  await audit(ctx, { workspaceId: input.workspaceId, action: 'intervention.execution_started', entityType: 'intervention', entityId: current.id, beforeVersion: current.version, afterVersion: executing.version });

  try {
    const created = await ctx.ports.jira.createIssue(executing.proposedPayload);
    const succeeded = await updateVersioned<Intervention>(ctx.repo, K.intervention(input.workspaceId, current.id), executing.version, c => ({
      ...c,
      status: 'succeeded',
      resultRef: created.key,
      resultUrl: created.url || null,
      errorCode: null,
      updatedAt: iso(ctx),
      version: c.version + 1
    }));
    await complete(ctx, claimed.storeKey, current.proposedPayload, created.key);
    await audit(ctx, { workspaceId: input.workspaceId, action: 'intervention.succeeded', entityType: 'intervention', entityId: current.id, beforeVersion: executing.version, afterVersion: succeeded.version, safeMetadata: { issueKey: created.key } });
    return { intervention: succeeded, duplicatePrevented: false };
  } catch (error) {
    const code = error instanceof AppError ? error.code : 'SOURCE_UNAVAILABLE';
    const failed = await updateVersioned<Intervention>(ctx.repo, K.intervention(input.workspaceId, current.id), executing.version, c => ({ ...c, status: 'failed', errorCode: code, updatedAt: iso(ctx), version: c.version + 1 }));
    await audit(ctx, { workspaceId: input.workspaceId, action: 'intervention.failed', entityType: 'intervention', entityId: current.id, beforeVersion: executing.version, afterVersion: failed.version, safeMetadata: { errorCode: code } });
    // The idempotency claim is intentionally kept: the outcome of a non-idempotent write may be unknown.
    throw new AppError(code === 'FORBIDDEN' || code === 'SOURCE_ACCESS_LOST' ? 'FORBIDDEN' : 'SOURCE_UNAVAILABLE', 'Jira did not confirm creation. The intervention is marked failed. Check Jira before proposing another.');
  }
}



