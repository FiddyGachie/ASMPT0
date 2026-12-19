import { AppError } from '../domain/errors';
import { transition } from '../domain/lifecycle';
import { extractAssumptionCandidates, extractEvidenceCandidates, type SourceText } from '../domain/discovery';
import { fingerprint, looksLikeInjection, sanitizeText, sha256 } from '../domain/text';
import { SCHEMA_VERSION, type Assumption, type Evidence, type Job, type SourceConnection, type WorkItem } from '../domain/types';
import { listAll, updateVersioned } from '../ports/repository';
import { authorize } from './access';
import { loadAssumption } from './assumptionService';
import { audit } from './audit';
import { iso, type Ctx } from './context';
import { persistEvidence } from './evidenceService';
import { claim, complete } from './idempotency';
import { K } from './keys';
import { issueHash, pageHash, MAX_WORK_ITEMS_PER_WORKSPACE } from './sourceService';
import { parse, schemas } from './validation';
import { z } from 'zod';
import { idString } from './validation';

const MAX_ITEMS_PER_RUN = 50;
const MAX_NEW_ASSUMPTIONS_PER_RUN = 25;
const MAX_NEW_EVIDENCE_PER_RUN = 50;

export interface DiscoveryResult {
  job: Job;
  counts: { itemsRead: number; inaccessible: number; assumptionCandidates: number; evidenceCandidates: number; duplicates: number; flaggedInjection: number };
  duplicate: boolean;
}

/**
 * User-initiated, scoped discovery. Source content is read as the current user (permissions
 * respected) and treated strictly as data. The output is candidates only: candidate assumptions
 * and unreviewed evidence. Nothing here activates, verifies or links anything.
 */
export async function startDiscovery(ctx: Ctx, payload: unknown): Promise<DiscoveryResult> {
  const input = parse(schemas.discoveryStart, payload);
  await authorize(ctx, input.workspaceId, 'contribute');
  const sources = await listAll<SourceConnection>(ctx.repo, K.sourcePrefix(input.workspaceId), 100);
  const scope = input.sourceIds?.length ? sources.filter(s => input.sourceIds?.includes(s.id)) : sources;
  if (input.sourceIds?.length && scope.length !== new Set(input.sourceIds).size) throw new AppError('NOT_FOUND', 'One or more selected sources are not connected to this workspace.');
  if (scope.length === 0) throw new AppError('APP_CONFIGURATION_REQUIRED', 'Connect a Jira project or Confluence space before running discovery.');

  const claimed = await claim<string>(ctx, 'discovery.start', `${input.workspaceId}:${input.idempotencyKey}`, { sources: scope.map(s => s.id).sort() });
  const zero = { itemsRead: 0, inaccessible: 0, assumptionCandidates: 0, evidenceCandidates: 0, duplicates: 0, flaggedInjection: 0 };
  if (!claimed.fresh) {
    const job = claimed.result ? await ctx.repo.get<Job>(K.job(input.workspaceId, claimed.result)) : undefined;
    if (job) return { job, counts: { ...zero, ...(job.summary as Partial<typeof zero>) }, duplicate: true };
    throw new AppError('DUPLICATE_REQUEST', 'This discovery request is already running.');
  }

  const now = iso(ctx);
  const job: Job = {
    id: ctx.newId('job'), workspaceId: input.workspaceId, type: 'discovery', idempotencyKey: input.idempotencyKey, status: 'running', attempts: 1, cursor: null,
    startedAt: now, finishedAt: null, safeError: null, correlationId: ctx.correlationId, summary: {}, createdAt: now, updatedAt: now, version: 1, schemaVersion: SCHEMA_VERSION
  };
  await ctx.repo.put(K.job(input.workspaceId, job.id), job);
  await complete(ctx, claimed.storeKey, { sources: scope.map(s => s.id).sort() }, job.id);

  const counts = { ...zero };
  const assumptions = (await listAll<Assumption>(ctx.repo, K.assumptionPrefix(input.workspaceId), 1000)).filter(a => a.lifecycleState === 'active' || a.lifecycleState === 'challenged' || a.lifecycleState === 'reinstated');
  const items = (await listAll<WorkItem>(ctx.repo, K.workItemPrefix(input.workspaceId), MAX_WORK_ITEMS_PER_WORKSPACE))
    .filter(w => scope.some(s => (s.provider === w.provider) && (s.provider === 'jira' ? w.projectRef === s.containerKey : w.projectRef === s.containerId)))
    .sort((a, b) => (b.sourceUpdatedAt ?? '').localeCompare(a.sourceUpdatedAt ?? ''))
    .slice(0, MAX_ITEMS_PER_RUN);

  // Evidence already recorded (any review state) for the same assumption and source is not suggested again.
  const norm = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim();
  const captured = new Map<string, string[]>();
  for (const e of await listAll<Evidence>(ctx.repo, K.evidencePrefix(input.workspaceId), 5000)) {
    const key = `|:`;
    captured.set(key, [...(captured.get(key) ?? []), norm(e.excerpt)]);
  }
  const alreadyCaptured = (assumptionId: string, provider: string, objectId: string, excerpt: string): boolean => {
    const text = norm(excerpt);
    return (captured.get(`|:`) ?? []).some(existing => existing.includes(text) || text.includes(existing));
  };

  let newAssumptions = 0;
  let newEvidence = 0;
  let errorCode: string | null = null;
  try {
    for (const item of items) {
      let source: SourceText | null = null;
      try {
        // Re-read as the current user so a person never discovers content they cannot see.
        if (item.provider === 'jira') {
          const issue = await ctx.ports.jira.getIssue(item.providerObjectId);
          if (issue) source = { provider: 'jira', objectId: issue.key, title: issue.summary, text: `${issue.summary}. ${issue.bodyText}`, version: issue.updated, canonicalUrl: issue.canonicalUrl };
          void issueHash;
        } else {
          const page = await ctx.ports.confluence.getPage(item.providerObjectId);
          if (page) source = { provider: 'confluence', objectId: page.id, title: page.title, text: `${page.title}. ${page.bodyText}`, version: String(page.versionNumber), canonicalUrl: page.canonicalUrl };
          void pageHash;
        }
      } catch (error) {
        if (!(error instanceof AppError && error.code === 'SOURCE_ACCESS_LOST')) throw error;
      }
      if (!source) {
        counts.inaccessible += 1;
        continue;
      }
      counts.itemsRead += 1;
      // Any instruction-like text in a source taints every candidate taken from it, so reviewers see the warning.
      const suspectSource = looksLikeInjection(source.text);

      for (const cand of extractAssumptionCandidates(source)) {
        if (newAssumptions >= MAX_NEW_ASSUMPTIONS_PER_RUN) break;
        const suspected = cand.suspectedInjection || suspectSource;
        if (suspected) counts.flaggedInjection += 1;
        const id = ctx.newId('asm');
        if (!(await ctx.repo.create(K.fingerprint(input.workspaceId, cand.fingerprint), { assumptionId: id }))) {
          counts.duplicates += 1;
          continue;
        }
        const statement = sanitizeText(cand.statement, 400);
        const record: Assumption = {
          id, workspaceId: input.workspaceId, title: sanitizeText(statement, 120).padEnd(8, '.'), statement: statement.padEnd(12, '.'),
          rationale: `Candidate extracted by heuristic_v1 from ${source.provider} ${source.objectId} (${cand.locator}). Requires human review.`,
          department: 'PMO', ownerRef: '', lifecycleState: 'candidate', expectedValidUntil: null, reviewDueAt: null, reviewRequired: true,
          reviewReason: suspected ? 'Source text contains instruction-like content. Treated as data; inspect before accepting.' : 'Discovered candidate awaiting review.',
          sourceRefs: [{ provider: source.provider, cloudId: null, containerId: null, objectId: source.objectId, objectType: source.provider === 'jira' ? 'issue' : 'page', canonicalUrl: source.canonicalUrl, version: source.version, lastModifiedAt: null, excerptLocator: cand.locator }],
          fingerprint: cand.fingerprint, origin: 'discovery', createdBy: ctx.accountId, lifecycleHistory: [], createdAt: iso(ctx), updatedAt: iso(ctx), version: 1, schemaVersion: SCHEMA_VERSION
        };
        await ctx.repo.put(K.assumption(input.workspaceId, id), record);
        newAssumptions += 1;
        counts.assumptionCandidates += 1;
      }

      for (const cand of extractEvidenceCandidates(source, assumptions)) {
        if (newEvidence >= MAX_NEW_EVIDENCE_PER_RUN) break;
        if (alreadyCaptured(cand.assumptionId, source.provider, source.objectId, cand.excerpt)) {
          counts.duplicates += 1;
          continue;
        }
        const suspected = cand.suspectedInjection || suspectSource;
        if (suspected) counts.flaggedInjection += 1;
        const id = ctx.newId('ev');
        if (!(await ctx.repo.create(K.fingerprint(input.workspaceId, cand.fingerprint), { evidenceId: id }))) {
          counts.duplicates += 1;
          continue;
        }
        const t = iso(ctx);
        const evidence: Evidence = {
          id, workspaceId: input.workspaceId, assumptionId: cand.assumptionId, title: sanitizeText(`${source.title} (${cand.locator})`, 160).padEnd(4, '.'), excerpt: cand.excerpt,
          polarity: cand.polarity, reviewState: 'unreviewed',
          sourceRef: { provider: source.provider, cloudId: null, containerId: null, objectId: source.objectId, objectType: source.provider === 'jira' ? 'issue' : 'page', canonicalUrl: source.canonicalUrl, version: source.version, lastModifiedAt: null, excerptLocator: cand.locator },
          sourceVersion: source.version, sourceUpdatedAt: null, observedAt: t, capturedAt: t, capturedBy: ctx.accountId, extractionMethod: 'heuristic_v1', freshnessState: 'current',
          reviewerRef: null, reviewedAt: null, reviewRationale: null, supersedesEvidenceId: null, suspectedInjection: suspected,
          contentHash: sha256(source.text), changeDetectedAt: null, createdAt: t, updatedAt: t, version: 1, schemaVersion: SCHEMA_VERSION
        };
        await persistEvidence(ctx, evidence);
        newEvidence += 1;
        counts.evidenceCandidates += 1;
      }
    }
  } catch (error) {
    errorCode = error instanceof AppError ? error.code : 'JOB_FAILED';
  }

  const finished: Job = { ...job, status: errorCode ? 'partial' : 'succeeded', finishedAt: iso(ctx), safeError: errorCode, summary: { ...counts }, updatedAt: iso(ctx), version: 2 };
  await ctx.repo.put(K.job(input.workspaceId, job.id), finished);
  await audit(ctx, { workspaceId: input.workspaceId, action: 'discovery.completed', entityType: 'job', entityId: job.id, safeMetadata: { ...counts, errorCode } });
  return { job: finished, counts, duplicate: false };
}

const mergeSchema = z.object({ workspaceId: idString, candidateId: idString, targetAssumptionId: idString, expectedVersion: z.number().int().min(1), rationale: z.string().trim().min(8).max(1000) }).strict();

/** Merge a duplicate candidate into an existing assumption. The candidate is retired and its source reference is kept. */
export async function mergeCandidate(ctx: Ctx, payload: unknown): Promise<Assumption> {
  const input = parse(mergeSchema, payload);
  await authorize(ctx, input.workspaceId, 'review');
  const candidate = await loadAssumption(ctx, input.workspaceId, input.candidateId);
  const target = await loadAssumption(ctx, input.workspaceId, input.targetAssumptionId);
  if (candidate.lifecycleState !== 'candidate') throw new AppError('CONFLICT_VERSION', 'Only candidates can be merged.');
  if (candidate.id === target.id || target.lifecycleState === 'retired' || target.lifecycleState === 'candidate') throw new AppError('VALIDATION_ERROR', 'Choose a different, non-retired accepted assumption as the merge target.');
  await updateVersioned<Assumption>(ctx.repo, K.assumption(input.workspaceId, target.id), target.version, t => ({ ...t, sourceRefs: [...t.sourceRefs, ...candidate.sourceRefs].slice(0, 20), updatedAt: iso(ctx), version: t.version + 1 }));
  const retired = await updateVersioned<Assumption>(ctx.repo, K.assumption(input.workspaceId, candidate.id), input.expectedVersion, c =>
    transition(c, 'retired', ctx.accountId, `Merged into ${target.id}: ${input.rationale}`.slice(0, 1000), { automated: false, now: iso(ctx) })
  );
  await audit(ctx, { workspaceId: input.workspaceId, action: 'candidate.merged', entityType: 'assumption', entityId: candidate.id, beforeVersion: input.expectedVersion, afterVersion: retired.version, rationale: input.rationale, safeMetadata: { target: target.id } });
  return retired;
}

export { fingerprint };



