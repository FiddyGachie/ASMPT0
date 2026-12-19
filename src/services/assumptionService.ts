import { AppError } from '../domain/errors';
import { assessAssumption } from '../domain/assessment';
import { transition } from '../domain/lifecycle';
import { fingerprint } from '../domain/text';
import { SCHEMA_VERSION, type Assumption, type AssessmentSnapshot, type Evidence, type Page } from '../domain/types';
import { listAll, updateVersioned } from '../ports/repository';
import { assertOwned, authorize } from './access';
import { audit } from './audit';
import { iso, type Ctx } from './context';
import { K } from './keys';
import { filteredPage } from './paging';
import { parse, schemas } from './validation';

export const MAX_ASSUMPTIONS_PER_WORKSPACE = 1000;

export async function loadAssumption(ctx: Ctx, workspaceId: string, assumptionId: string): Promise<Assumption> {
  return assertOwned(await ctx.repo.get<Assumption>(K.assumption(workspaceId, assumptionId)), workspaceId, 'Assumption');
}

export async function evidenceForAssumption(ctx: Ctx, workspaceId: string, assumptionId: string): Promise<Evidence[]> {
  const links = await listAll<{ evidenceId: string }>(ctx.repo, K.evidenceLinkPrefix(workspaceId, assumptionId), 500);
  const records = await Promise.all(links.map(link => ctx.repo.get<Evidence>(K.evidence(workspaceId, link.evidenceId))));
  return records.filter((r): r is Evidence => r !== undefined && r.workspaceId === workspaceId);
}

export async function createAssumption(ctx: Ctx, payload: unknown): Promise<Assumption> {
  const input = parse(schemas.assumptionCreate, payload);
  await authorize(ctx, input.workspaceId, input.accept ? 'review' : 'contribute');
  const existing = await ctx.repo.list(K.assumptionPrefix(input.workspaceId), { limit: 1, cursor: null });
  if (existing.nextCursor !== null && (await countCapped(ctx, input.workspaceId)) >= MAX_ASSUMPTIONS_PER_WORKSPACE) {
    throw new AppError('VALIDATION_ERROR', `A workspace supports at most ${MAX_ASSUMPTIONS_PER_WORKSPACE} assumptions.`);
  }
  const now = iso(ctx);
  const fp = fingerprint(input.statement);
  const fpKey = K.fingerprint(input.workspaceId, fp);
  const id = ctx.newId('asm');
  const claimed = await ctx.repo.create(fpKey, { assumptionId: id });
  if (!claimed) throw new AppError('DUPLICATE_REQUEST', 'An assumption with the same statement already exists in this workspace.');
  const record: Assumption = {
    id,
    workspaceId: input.workspaceId,
    title: input.title,
    statement: input.statement,
    rationale: input.rationale,
    department: input.department,
    ownerRef: input.ownerRef,
    lifecycleState: input.accept ? 'active' : 'candidate',
    expectedValidUntil: input.expectedValidUntil ?? null,
    reviewDueAt: input.reviewDueAt ?? null,
    reviewRequired: false,
    reviewReason: null,
    sourceRefs: [],
    fingerprint: fp,
    origin: 'manual',
    createdBy: ctx.accountId,
    lifecycleHistory: input.accept
      ? [{ from: 'candidate', to: 'active', actor: ctx.accountId, rationale: 'Accepted at creation by an authorised reviewer.', at: now, automated: false, version: 1 }]
      : [],
    createdAt: now,
    updatedAt: now,
    version: 1,
    schemaVersion: SCHEMA_VERSION
  };
  await ctx.repo.put(K.assumption(input.workspaceId, id), record);
  await audit(ctx, { workspaceId: input.workspaceId, action: 'assumption.created', entityType: 'assumption', entityId: id, afterVersion: 1, safeMetadata: { lifecycle: record.lifecycleState } });
  return record;
}

async function countCapped(ctx: Ctx, workspaceId: string): Promise<number> {
  return (await listAll<Assumption>(ctx.repo, K.assumptionPrefix(workspaceId), MAX_ASSUMPTIONS_PER_WORKSPACE)).length;
}

export async function listAssumptions(ctx: Ctx, payload: unknown): Promise<Page<Assumption> & { scanLimited: boolean }> {
  const input = parse(schemas.assumptionList, payload);
  await authorize(ctx, input.workspaceId, 'read');
  const needle = input.search?.toLowerCase();
  const page = await filteredPage<Assumption>(ctx.repo, K.assumptionPrefix(input.workspaceId), { cursor: input.cursor ?? null, limit: input.limit }, a =>
    (input.lifecycle ? a.lifecycleState === input.lifecycle : true) &&
    (input.department ? a.department === input.department : true) &&
    (needle ? a.title.toLowerCase().includes(needle) || a.statement.toLowerCase().includes(needle) : true)
  );
  return { items: page.items, nextCursor: page.nextCursor, scanLimited: page.scanLimited };
}

export async function getAssumption(ctx: Ctx, payload: unknown): Promise<{ assumption: Assumption; assessment: AssessmentSnapshot; evidenceCount: number }> {
  const input = parse(schemas.assumptionGet, payload);
  await authorize(ctx, input.workspaceId, 'read');
  const assumption = await loadAssumption(ctx, input.workspaceId, input.assumptionId);
  const evidence = await evidenceForAssumption(ctx, input.workspaceId, input.assumptionId);
  return { assumption, assessment: assessAssumption(evidence), evidenceCount: evidence.length };
}

export async function updateAssumption(ctx: Ctx, payload: unknown): Promise<Assumption> {
  const input = parse(schemas.assumptionUpdate, payload);
  await authorize(ctx, input.workspaceId, 'contribute');
  await loadAssumption(ctx, input.workspaceId, input.assumptionId);
  const updated = await updateVersioned<Assumption>(ctx.repo, K.assumption(input.workspaceId, input.assumptionId), input.expectedVersion, current => {
    if (current.lifecycleState === 'retired') throw new AppError('CONFLICT_VERSION', 'Retired assumptions cannot be edited.');
    return {
      ...current,
      title: input.title ?? current.title,
      statement: input.statement ?? current.statement,
      rationale: input.rationale ?? current.rationale,
      department: input.department ?? current.department,
      ownerRef: input.ownerRef ?? current.ownerRef,
      expectedValidUntil: input.expectedValidUntil === undefined ? current.expectedValidUntil : input.expectedValidUntil,
      reviewDueAt: input.reviewDueAt === undefined ? current.reviewDueAt : input.reviewDueAt,
      updatedAt: iso(ctx),
      version: current.version + 1
    };
  });
  await audit(ctx, { workspaceId: input.workspaceId, action: 'assumption.updated', entityType: 'assumption', entityId: updated.id, beforeVersion: input.expectedVersion, afterVersion: updated.version });
  return updated;
}

/** Human lifecycle decision. Backend policy decides which transitions exist. */
export async function transitionAssumption(ctx: Ctx, payload: unknown): Promise<Assumption> {
  const input = parse(schemas.assumptionTransition, payload);
  await authorize(ctx, input.workspaceId, 'review');
  await loadAssumption(ctx, input.workspaceId, input.assumptionId);
  const updated = await updateVersioned<Assumption>(ctx.repo, K.assumption(input.workspaceId, input.assumptionId), input.expectedVersion, current =>
    transition(current, input.to, ctx.accountId, input.rationale, { automated: false, now: iso(ctx) })
  );
  await audit(ctx, { workspaceId: input.workspaceId, action: `assumption.${input.to}`, entityType: 'assumption', entityId: updated.id, beforeVersion: input.expectedVersion, afterVersion: updated.version, rationale: input.rationale, safeMetadata: { to: input.to } });
  return updated;
}

/** Accept or dismiss a discovery candidate. Acceptance is the explicit approval that creates an active assumption. */
export async function decideCandidate(ctx: Ctx, payload: unknown): Promise<Assumption> {
  const input = parse(schemas.candidateDecision, payload);
  await authorize(ctx, input.workspaceId, 'review');
  const current = await loadAssumption(ctx, input.workspaceId, input.assumptionId);
  if (current.lifecycleState !== 'candidate') throw new AppError('CONFLICT_VERSION', 'Only candidate assumptions can be accepted or dismissed.');
  const target = input.decision === 'accept' ? 'active' : 'retired';
  const updated = await updateVersioned<Assumption>(ctx.repo, K.assumption(input.workspaceId, input.assumptionId), input.expectedVersion, c =>
    transition(c, target, ctx.accountId, input.rationale, { automated: false, now: iso(ctx) })
  );
  await audit(ctx, { workspaceId: input.workspaceId, action: `candidate.${input.decision === 'accept' ? 'accepted' : 'dismissed'}`, entityType: 'assumption', entityId: updated.id, beforeVersion: input.expectedVersion, afterVersion: updated.version, rationale: input.rationale });
  return updated;
}

