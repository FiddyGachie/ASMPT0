import { AppError } from '../domain/errors';
import { sanitizeText, sha256 } from '../domain/text';
import { SCHEMA_VERSION, type Assumption, type ChangeRecord, type Evidence, type Freshness, type Job, type SourceConnection, type WorkItem } from '../domain/types';
import { listAll, updateVersioned } from '../ports/repository';
import type { JiraIssueRecord, ConfluencePageRecord } from '../ports/atlassian';
import { authorize } from './access';
import { audit } from './audit';
import { iso, type Ctx } from './context';
import { recomputeAssumption } from './evidenceService';
import { createInvestigation } from './investigationService';
import { claim, complete } from './idempotency';
import { K, invertedStamp } from './keys';
import { parse, schemas } from './validation';

export const MAX_SOURCES_PER_WORKSPACE = 20;
export const MAX_WORK_ITEMS_PER_WORKSPACE = 2000;
const PAGES_PER_SYNC = 4;
const ISSUES_PER_PAGE = 50;
const CONFLUENCE_PER_PAGE = 25;
const INITIAL_LOOKBACK_DAYS = 90;

export const issueHash = (i: Pick<JiraIssueRecord, 'summary' | 'status' | 'bodyText'>): string => sha256(`${i.summary}|${i.status}|${i.bodyText}`);
export const pageHash = (p: Pick<ConfluencePageRecord, 'title' | 'bodyText'>): string => sha256(`${p.title}|${p.bodyText}`);

export async function searchContainers(ctx: Ctx, payload: unknown): Promise<{ items: { id: string; key: string; name: string }[]; nextCursor: string | null; nextStartAt: number | null }> {
  const input = parse(schemas.sourceSearch, payload);
  await authorize(ctx, input.workspaceId, 'admin');
  if (input.provider === 'jira') {
    const page = await ctx.ports.jira.listProjects(input.query, input.startAt, 25);
    return { items: page.items, nextCursor: null, nextStartAt: page.nextStartAt };
  }
  const page = await ctx.ports.confluence.listSpaces(input.cursor ?? null, 25);
  const q = input.query.toLowerCase();
  return { items: q ? page.items.filter(s => s.name.toLowerCase().includes(q) || s.key.toLowerCase().includes(q)) : page.items, nextCursor: page.nextCursor, nextStartAt: null };
}

/** Admin selects a project/space. Access is verified as the current user before it is stored. */
export async function connectSource(ctx: Ctx, payload: unknown): Promise<SourceConnection> {
  const input = parse(schemas.sourceConnect, payload);
  await authorize(ctx, input.workspaceId, 'admin');
  const existing = await listAll<SourceConnection>(ctx.repo, K.sourcePrefix(input.workspaceId), 100);
  if (existing.length >= MAX_SOURCES_PER_WORKSPACE) throw new AppError('VALIDATION_ERROR', `At most ${MAX_SOURCES_PER_WORKSPACE} sources can be connected.`);
  if (existing.some(s => s.provider === input.provider && s.containerKey === input.containerKey)) throw new AppError('DUPLICATE_REQUEST', 'This source is already connected.');
  let containerId: string;
  let displayName: string;
  if (input.provider === 'jira') {
    const project = await ctx.ports.jira.getProject(input.containerKey);
    if (!project) throw new AppError('SOURCE_ACCESS_LOST', 'The Jira project was not found or you cannot access it.');
    containerId = project.id;
    displayName = project.name;
  } else {
    const space = await ctx.ports.confluence.getSpaceByKey(input.containerKey);
    if (!space) throw new AppError('SOURCE_ACCESS_LOST', 'The Confluence space was not found or you cannot access it.');
    containerId = space.id;
    displayName = space.name;
  }
  const now = iso(ctx);
  const source: SourceConnection = {
    id: ctx.newId('src'),
    workspaceId: input.workspaceId,
    provider: input.provider,
    containerKey: input.containerKey,
    containerId,
    displayName: sanitizeText(displayName, 160),
    connectedBy: ctx.accountId,
    health: 'never_synced',
    lastSuccessfulSyncAt: null,
    lastAttemptAt: null,
    lastErrorCode: null,
    checkpoint: { cursor: null, updatedSince: null, newestSeen: null },
    itemCount: 0,
    createdAt: now,
    updatedAt: now,
    version: 1,
    schemaVersion: SCHEMA_VERSION
  };
  await ctx.repo.put(K.source(input.workspaceId, source.id), source);
  await ctx.repo.put(K.sourceLookup(input.provider, input.containerKey, input.workspaceId), { sourceId: source.id });
  await audit(ctx, { workspaceId: input.workspaceId, action: 'source.connected', entityType: 'source', entityId: source.id, afterVersion: 1, safeMetadata: { provider: input.provider, container: input.containerKey } });
  return source;
}

export async function listSources(ctx: Ctx, payload: unknown): Promise<{ items: SourceConnection[] }> {
  const input = parse(schemas.sourceList, payload);
  await authorize(ctx, input.workspaceId, 'read');
  return { items: await listAll<SourceConnection>(ctx.repo, K.sourcePrefix(input.workspaceId), 100) };
}

/** Disconnect stops syncing and removes cached work items for the source. Evidence is kept but marked access_lost. */
export async function disconnectSource(ctx: Ctx, payload: unknown): Promise<{ removedItems: number }> {
  const input = parse(schemas.sourceDisconnect, payload);
  await authorize(ctx, input.workspaceId, 'admin');
  const source = await ctx.repo.get<SourceConnection>(K.source(input.workspaceId, input.sourceId));
  if (!source) throw new AppError('NOT_FOUND', 'Source not found.');
  const items = (await listAll<WorkItem>(ctx.repo, K.workItemPrefix(input.workspaceId), MAX_WORK_ITEMS_PER_WORKSPACE)).filter(w => belongsTo(w, source));
  for (const item of items) {
    await markEvidenceFor(ctx, input.workspaceId, item.provider, item.providerObjectId, 'access_lost', null);
    await ctx.repo.delete(K.workItem(input.workspaceId, item.provider, item.providerObjectId));
  }
  await ctx.repo.delete(K.source(input.workspaceId, source.id));
  await ctx.repo.delete(K.sourceLookup(source.provider, source.containerKey, input.workspaceId));
  await audit(ctx, { workspaceId: input.workspaceId, action: 'source.disconnected', entityType: 'source', entityId: source.id, beforeVersion: source.version, rationale: input.rationale, safeMetadata: { removedItems: items.length } });
  return { removedItems: items.length };
}

const belongsTo = (item: WorkItem, source: SourceConnection): boolean =>
  (source.provider === 'jira' && item.provider === 'jira' && item.projectRef === source.containerKey) || (source.provider === 'confluence' && item.provider === 'confluence' && item.projectRef === source.containerId);

interface Upsert {
  changeClass: ChangeRecord['changeClass'];
  affected: string[];
}

async function upsertWorkItem(ctx: Ctx, source: SourceConnection, next: Omit<WorkItem, 'id' | 'version' | 'schemaVersion' | 'createdAt' | 'updatedAt' | 'workspaceId' | 'syncState'>, count: { items: number }): Promise<Upsert> {
  const key = K.workItem(source.workspaceId, next.provider, next.providerObjectId);
  const current = await ctx.repo.get<WorkItem>(key);
  const now = iso(ctx);
  if (!current && count.items >= MAX_WORK_ITEMS_PER_WORKSPACE) throw new AppError('VALIDATION_ERROR', 'The workspace reached its cached work item limit.');
  const record: WorkItem = {
    ...next,
    id: current?.id ?? ctx.newId('wi'),
    workspaceId: source.workspaceId,
    syncState: 'current',
    createdAt: current?.createdAt ?? now,
    updatedAt: now,
    version: (current?.version ?? 0) + 1,
    schemaVersion: SCHEMA_VERSION
  };
  await ctx.repo.put(key, record);
  if (!current) {
    count.items += 1;
    return { changeClass: 'new', affected: [] };
  }
  if (current.contentHash === next.contentHash) {
    const restored = await markEvidenceFor(ctx, source.workspaceId, next.provider, next.providerObjectId, 'restore', next.contentHash);
    return { changeClass: 'unchanged', affected: restored };
  }
  const affected = await markEvidenceFor(ctx, source.workspaceId, next.provider, next.providerObjectId, 'stale', next.contentHash);
  return { changeClass: 'changed', affected };
}

/**
 * Updates freshness of evidence linked to a source object.
 * - 'stale': only evidence captured from different content is marked stale (and changeDetectedAt set).
 * - 'restore': access_lost evidence whose captured hash equals the current hash becomes current again.
 * - other freshness values are applied directly.
 * Returns affected evidence IDs.
 */
export async function markEvidenceFor(ctx: Ctx, workspaceId: string, provider: string, objectId: string, mode: Freshness | 'restore', currentHash: string | null): Promise<string[]> {
  const links = await listAll<{ evidenceId: string }>(ctx.repo, K.evidenceBySourcePrefix(workspaceId, provider, objectId), 200);
  const touched: string[] = [];
  const assumptions = new Set<string>();
  for (const link of links) {
    const evidence = await ctx.repo.get<Evidence>(K.evidence(workspaceId, link.evidenceId));
    if (!evidence) continue;
    let target: Freshness | null = null;
    if (mode === 'stale') target = evidence.contentHash !== null && currentHash !== null && evidence.contentHash === currentHash ? (evidence.freshnessState === 'access_lost' ? 'current' : null) : 'stale';
    else if (mode === 'restore') target = evidence.freshnessState === 'access_lost' || evidence.freshnessState === 'stale' ? (evidence.contentHash === currentHash ? 'current' : 'stale') : null;
    else target = mode;
    if (!target || target === evidence.freshnessState) continue;
    const next = await updateVersioned<Evidence>(ctx.repo, K.evidence(workspaceId, evidence.id), evidence.version, e => ({
      ...e,
      freshnessState: target as Freshness,
      changeDetectedAt: target === 'stale' ? (e.changeDetectedAt ?? iso(ctx)) : e.changeDetectedAt,
      updatedAt: iso(ctx),
      version: e.version + 1
    }));
    touched.push(next.id);
    assumptions.add(next.assumptionId);
  }
  for (const assumptionId of assumptions) await recomputeAssumption(ctx, workspaceId, assumptionId);
  return touched;
}

async function recordChange(ctx: Ctx, workspaceId: string, item: { provider: string; objectId: string; version: string | null; hash: string | null }, upsert: Upsert, previous: WorkItem | undefined): Promise<void> {
  if (upsert.changeClass === 'unchanged') return;
  const id = ctx.newId('chg');
  const record: ChangeRecord = {
    id,
    workspaceId,
    provider: item.provider,
    objectId: item.objectId,
    changeClass: upsert.changeClass,
    previousVersion: previous?.sourceUpdatedAt ?? null,
    currentVersion: item.version,
    previousHash: previous?.contentHash ?? null,
    currentHash: item.hash,
    detectedAt: iso(ctx),
    affectedEvidenceIds: upsert.affected
  };
  await ctx.repo.put(K.change(workspaceId, invertedStamp(ctx.now()), id), record);
}

/** Open a traceable investigation for each live assumption whose evidence changed. Deduped by content hash. */
async function investigateChanges(ctx: Ctx, workspaceId: string, evidenceIds: string[], hashRef: string): Promise<number> {
  const assumptionIds = new Set<string>();
  for (const id of evidenceIds) {
    const e = await ctx.repo.get<Evidence>(K.evidence(workspaceId, id));
    if (e && e.reviewState === 'verified') assumptionIds.add(e.assumptionId);
  }
  let opened = 0;
  for (const assumptionId of assumptionIds) {
    const a = await ctx.repo.get<Assumption>(K.assumption(workspaceId, assumptionId));
    if (!a || a.lifecycleState === 'retired' || a.lifecycleState === 'candidate') continue;
    const { duplicate } = await createInvestigation(ctx, workspaceId, { assumptionId, triggerType: 'source_changed', triggerRef: hashRef.slice(0, 100), idempotencyKey: `chg-${assumptionId}-${hashRef.slice(0, 24)}` });
    if (!duplicate) opened += 1;
  }
  return opened;
}

const jiraDate = (iso8601: string): string => {
  const d = new Date(iso8601);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};

export interface SyncResult {
  job: Job;
  source: SourceConnection;
  duplicate: boolean;
}

/**
 * User-initiated bounded sync (contributor+). Reads as the current user, so Jira/Confluence
 * permissions are honoured. Resumable: the checkpoint is persisted after every page.
 */
export async function syncSource(ctx: Ctx, payload: unknown): Promise<SyncResult> {
  const input = parse(schemas.sourceSync, payload);
  await authorize(ctx, input.workspaceId, 'contribute');
  let source = await ctx.repo.get<SourceConnection>(K.source(input.workspaceId, input.sourceId));
  if (!source) throw new AppError('NOT_FOUND', 'Source not found.');
  const claimed = await claim<string>(ctx, 'source.sync', `${input.sourceId}:${input.idempotencyKey}`, { s: input.sourceId });
  if (!claimed.fresh) {
    const jobId = claimed.result;
    const job = jobId ? await ctx.repo.get<Job>(K.job(input.workspaceId, jobId)) : undefined;
    if (job) return { job, source, duplicate: true };
    throw new AppError('DUPLICATE_REQUEST', 'This sync request is already running.');
  }
  const now = iso(ctx);
  let job: Job = {
    id: ctx.newId('job'),
    workspaceId: input.workspaceId,
    type: 'source_sync',
    idempotencyKey: input.idempotencyKey,
    status: 'running',
    attempts: 1,
    cursor: source.checkpoint.cursor,
    startedAt: now,
    finishedAt: null,
    safeError: null,
    correlationId: ctx.correlationId,
    summary: { new: 0, changed: 0, unchanged: 0, investigationsOpened: 0 },
    createdAt: now,
    updatedAt: now,
    version: 1,
    schemaVersion: SCHEMA_VERSION
  };
  await ctx.repo.put(K.job(input.workspaceId, job.id), job); // persist before executing
  await complete(ctx, claimed.storeKey, { s: input.sourceId }, job.id);

  const counts = { new: 0, changed: 0, unchanged: 0, investigationsOpened: 0 };
  const itemCount = { items: (await listAll<WorkItem>(ctx.repo, K.workItemPrefix(input.workspaceId), MAX_WORK_ITEMS_PER_WORKSPACE)).length };
  const { containerKey, containerId } = source;
  let cursor = source.checkpoint.cursor;
  let newestSeen = source.checkpoint.newestSeen;
  let updatedSince = source.checkpoint.updatedSince;
  let finished = false;
  let health: SourceConnection['health'] = 'ok';
  let errorCode: string | null = null;
  let safeError: string | null = null;

  try {
    for (let pageNo = 0; pageNo < PAGES_PER_SYNC; pageNo += 1) {
      let items: { provider: 'jira' | 'confluence'; objectId: string; version: string | null; hash: string | null; updated: string; next: Parameters<typeof upsertWorkItem>[2] }[] = [];
      let nextCursor: string | null = null;
      if (source.provider === 'jira') {
        const since = updatedSince ? `updated >= "${jiraDate(updatedSince)}"` : `updated >= -${INITIAL_LOOKBACK_DAYS}d`;
        const jql = `project = "${source.containerKey.replace(/"/g, '')}" AND ${since} ORDER BY updated ASC`;
        const page = await ctx.ports.jira.searchIssues(jql, cursor, ISSUES_PER_PAGE);
        nextCursor = page.nextCursor;
        items = page.items.map(issue => {
          const hash = issueHash(issue);
          return {
            provider: 'jira' as const,
            objectId: issue.key,
            version: issue.updated,
            hash,
            updated: issue.updated,
            next: {
              provider: 'jira' as const,
              providerObjectId: issue.key,
              externalId: issue.id || null,
              issueKey: issue.key,
              title: sanitizeText(issue.summary, 255),
              status: sanitizeText(issue.status, 60),
              projectRef: issue.projectKey || containerKey,
              dueDate: issue.dueDate,
              sourceUpdatedAt: issue.updated,
              canonicalUrl: issue.canonicalUrl,
              contentHash: hash,
              bodyExcerpt: sanitizeText(issue.bodyText, 1500),
              nodeType: 'jira_issue' as const
            }
          };
        });
      } else {
        const page = await ctx.ports.confluence.listPages(source.containerId, cursor, CONFLUENCE_PER_PAGE);
        nextCursor = page.nextCursor;
        const fresh = updatedSince ? page.items.filter(p => p.updated > updatedSince!) : page.items;
        // Pages arrive newest-first; once one is not newer than the checkpoint, the remainder is already synced.
        if (updatedSince && fresh.length < page.items.length) nextCursor = null;
        items = fresh.map(p => {
          const hash = pageHash(p);
          return {
            provider: 'confluence' as const,
            objectId: p.id,
            version: String(p.versionNumber),
            hash,
            updated: p.updated,
            next: {
              provider: 'confluence' as const,
              providerObjectId: p.id,
              externalId: p.id || null,
              issueKey: null,
              title: sanitizeText(p.title, 255),
              status: p.status,
              projectRef: containerId,
              dueDate: null,
              sourceUpdatedAt: p.updated,
              canonicalUrl: p.canonicalUrl,
              contentHash: hash,
              bodyExcerpt: sanitizeText(p.bodyText, 1500),
              nodeType: 'confluence_page' as const
            }
          };
        });
      }
      for (const item of items) {
        const previous = await ctx.repo.get<WorkItem>(K.workItem(input.workspaceId, item.provider, item.objectId));
        const result = await upsertWorkItem(ctx, source, item.next, itemCount);
        counts[result.changeClass === 'new' ? 'new' : result.changeClass === 'changed' ? 'changed' : 'unchanged'] += 1;
        await recordChange(ctx, input.workspaceId, item, result, previous);
        if (result.changeClass === 'changed' && result.affected.length) counts.investigationsOpened += await investigateChanges(ctx, input.workspaceId, result.affected, item.hash ?? item.version ?? 'chg');
        if (!newestSeen || item.updated > newestSeen) newestSeen = item.updated;
      }
      cursor = nextCursor;
      // Persist the checkpoint after every page so a failure resumes here, not from scratch.
      source = await persistSource(ctx, source, { checkpoint: { cursor, updatedSince, newestSeen }, health: 'ok', lastErrorCode: null, lastAttemptAt: iso(ctx) });
      if (!cursor) {
        finished = true;
        break;
      }
    }
    if (finished) {
      updatedSince = newestSeen ?? updatedSince;
      source = await persistSource(ctx, source, { checkpoint: { cursor: null, updatedSince, newestSeen: null }, lastSuccessfulSyncAt: iso(ctx), itemCount: itemCount.items });
    }
  } catch (error) {
    const code = error instanceof AppError ? error.code : 'JOB_FAILED';
    errorCode = code;
    safeError = error instanceof AppError ? error.message : 'The sync failed unexpectedly.';
    health = code === 'SOURCE_ACCESS_LOST' ? 'access_lost' : 'degraded';
    if (code === 'SOURCE_ACCESS_LOST') await markSourceEvidence(ctx, source);
    source = await persistSource(ctx, source, { health, lastErrorCode: code, lastAttemptAt: iso(ctx) });
    ctx.log.warn('source sync failed', { code, provider: source.provider, correlationId: ctx.correlationId });
  }

  job = {
    ...job,
    status: errorCode ? (counts.new + counts.changed + counts.unchanged > 0 ? 'partial' : 'failed') : 'succeeded',
    cursor,
    finishedAt: iso(ctx),
    safeError,
    summary: { ...counts, complete: finished },
    updatedAt: iso(ctx),
    version: job.version + 1
  };
  await ctx.repo.put(K.job(input.workspaceId, job.id), job);
  await audit(ctx, { workspaceId: input.workspaceId, action: errorCode ? 'source.sync_failed' : 'source.synced', entityType: 'source', entityId: source.id, safeMetadata: { new: counts.new, changed: counts.changed, unchanged: counts.unchanged, complete: finished, errorCode } });
  return { job, source, duplicate: false };
}

async function markSourceEvidence(ctx: Ctx, source: SourceConnection): Promise<void> {
  const items = (await listAll<WorkItem>(ctx.repo, K.workItemPrefix(source.workspaceId), MAX_WORK_ITEMS_PER_WORKSPACE)).filter(w => belongsTo(w, source));
  for (const item of items) await markEvidenceFor(ctx, source.workspaceId, item.provider, item.providerObjectId, 'access_lost', null);
}

async function persistSource(ctx: Ctx, source: SourceConnection, patch: Partial<SourceConnection>): Promise<SourceConnection> {
  return updateVersioned<SourceConnection>(ctx.repo, K.source(source.workspaceId, source.id), source.version, current => ({ ...current, ...patch, updatedAt: iso(ctx), version: current.version + 1 }));
}




