import { AppError } from '../domain/errors';
import { payloadHash } from '../domain/text';
import { SCHEMA_VERSION, type Evidence, type Intervention, type Job, type Workspace } from '../domain/types';
import { listAll } from '../ports/repository';
import { asRecord, asString } from '../infra/http';
import { audit } from './audit';
import { iso, type Ctx } from './context';
import { markEvidenceFor } from './sourceService';
import { K } from './keys';

const ISSUE_KEY = /^([A-Z][A-Z0-9_]{1,19})-\d{1,9}$/;
const NUMERIC_ID = /^\d{1,20}$/;
const SPACE_KEY = /^[A-Za-z0-9~_-]{1,255}$/;

export interface ParsedSourceEvent {
  provider: 'jira' | 'confluence';
  objectId: string;
  containerKey: string;
  kind: 'updated' | 'deleted';
  eventType: string;
  stamp: string;
}

/** Validates and normalises a Forge product event. Returns null for anything malformed or unsupported. */
export function parseSourceEvent(raw: unknown): ParsedSourceEvent | null {
  const event = asRecord(raw);
  const eventType = asString(event.eventType);
  if (eventType === 'avi:jira:updated:issue' || eventType === 'avi:jira:deleted:issue') {
    const issue = asRecord(event.issue);
    const key = asString(issue.key);
    const match = ISSUE_KEY.exec(key);
    if (!match?.[1]) return null;
    const stamp = asString(asRecord(issue.fields).updated) || asString(event.eventCreatedDate) || asString(asRecord(event.changelog).id) || payloadHash(event).slice(0, 16);
    return { provider: 'jira', objectId: key, containerKey: match[1], kind: eventType.includes('deleted') ? 'deleted' : 'updated', eventType, stamp };
  }
  if (eventType === 'avi:confluence:updated:page') {
    const content = asRecord(event.content);
    const id = asString(content.id);
    const space = asRecord(content.space);
    const spaceKey = asString(content.spaceKey) || asString(space.key);
    if (!NUMERIC_ID.test(id) || !SPACE_KEY.test(spaceKey)) return null;
    const stamp = asString(event.eventCreatedDate) || asString(asRecord(content.version).number) || payloadHash(event).slice(0, 16);
    return { provider: 'confluence', objectId: id, containerKey: spaceKey, kind: 'updated', eventType, stamp };
  }
  return null;
}

/**
 * Product events may be delayed, duplicated or missed. This handler is idempotent (atomic event
 * key), only touches workspaces that selected the container, and never reads source content
 * (events carry no user context). It marks linked evidence stale and records a dirty marker so
 * scheduled reconciliation and the next user-initiated sync pick the object up.
 */
export async function handleSourceEvent(ctx: Ctx, raw: unknown): Promise<{ handled: boolean; reason: string; workspaces: number }> {
  const event = parseSourceEvent(raw);
  if (!event) return { handled: false, reason: 'unsupported_or_malformed', workspaces: 0 };
  const eventKey = K.event(payloadHash([event.eventType, event.objectId, event.stamp]));
  if (!(await ctx.repo.create(eventKey, { at: iso(ctx) }))) return { handled: false, reason: 'duplicate_event', workspaces: 0 };

  let workspaces = 0;
  for (const entry of await ctx.repo.list<{ sourceId: string }>(K.sourceLookupPrefix(event.provider, event.containerKey), { limit: 100 }).then(r => r.entries)) {
    const workspaceId = entry.key.slice(K.sourceLookupPrefix(event.provider, event.containerKey).length);
    if (!workspaceId) continue;
    workspaces += 1;
    await ctx.repo.put(K.dirty(workspaceId, event.provider, event.objectId), { eventType: event.eventType, at: iso(ctx), kind: event.kind });
    const affected = await markEvidenceFor(ctx, workspaceId, event.provider, event.objectId, event.kind === 'deleted' ? 'source_deleted' : 'stale', null);
    await audit(ctx, { workspaceId, system: true, action: 'source.event_received', entityType: 'source_object', entityId: event.objectId, safeMetadata: { provider: event.provider, kind: event.kind, affectedEvidence: affected.length } });
  }
  return { handled: true, reason: 'ok', workspaces };
}

const STUCK_MS = 10 * 60 * 1000;
const WORKSPACES_PER_RUN = 5;
const OBJECTS_PER_WORKSPACE = 40;

export interface ReconcileSummary {
  workspaces: number;
  probed: number;
  markedStale: number;
  markedDeleted: number;
  unverifiable: number;
  stuckInterventions: number;
  errors: number;
}

/**
 * Scheduled reconciliation (system context, no user). Uses metadata-only probes as the app, so it
 * can detect version changes and deletions but never reads content and never concludes
 * "access lost" (an app probe cannot speak for a user). Resumable via a persisted cursor.
 */
export async function reconcile(ctx: Ctx): Promise<ReconcileSummary> {
  const summary: ReconcileSummary = { workspaces: 0, probed: 0, markedStale: 0, markedDeleted: 0, unverifiable: 0, stuckInterventions: 0, errors: 0 };
  const cursorRecord = await ctx.repo.get<{ cursor: string | null }>(K.reconcileCursor);
  const page = await ctx.repo.list<Workspace>(K.workspacePrefix, { cursor: cursorRecord?.cursor ?? null, limit: WORKSPACES_PER_RUN });
  for (const entry of page.entries) {
    const workspace = entry.value;
    summary.workspaces += 1;
    try {
      const evidence = (await listAll<Evidence>(ctx.repo, K.evidencePrefix(workspace.id), 500))
        .filter(e => (e.sourceRef.provider === 'jira' || e.sourceRef.provider === 'confluence') && (e.freshnessState === 'current' || e.freshnessState === 'unknown'))
        .slice(0, OBJECTS_PER_WORKSPACE);
      const seen = new Set<string>();
      for (const e of evidence) {
        const id = `${e.sourceRef.provider}:${e.sourceRef.objectId}`;
        if (seen.has(id)) continue;
        seen.add(id);
        summary.probed += 1;
        if (e.sourceRef.provider === 'jira') {
          const probe = await ctx.ports.jira.probeIssueAsApp(e.sourceRef.objectId);
          if (probe.visibility === 'forbidden_or_missing') summary.unverifiable += 1;
          else if (probe.updated && probe.updated !== e.sourceVersion) summary.markedStale += (await markEvidenceFor(ctx, workspace.id, 'jira', e.sourceRef.objectId, 'stale', null)).length;
        } else {
          const probe = await ctx.ports.confluence.probePageAsApp(e.sourceRef.objectId);
          if (probe.visibility === 'deleted') summary.markedDeleted += (await markEvidenceFor(ctx, workspace.id, 'confluence', e.sourceRef.objectId, 'source_deleted', null)).length;
          else if (probe.visibility === 'forbidden_or_missing') summary.unverifiable += 1;
          else if (probe.versionNumber !== null && String(probe.versionNumber) !== e.sourceVersion) summary.markedStale += (await markEvidenceFor(ctx, workspace.id, 'confluence', e.sourceRef.objectId, 'stale', null)).length;
        }
      }
      // Clear dirty markers that this pass has handled.
      for (const marker of (await ctx.repo.list<unknown>(K.dirtyPrefix(workspace.id), { limit: 100 })).entries) await ctx.repo.delete(marker.key);

      for (const intervention of await listAll<Intervention>(ctx.repo, K.interventionPrefix(workspace.id), 200)) {
        if (intervention.status === 'executing' && ctx.now().getTime() - Date.parse(intervention.updatedAt) > STUCK_MS) {
          await ctx.repo.put(K.intervention(workspace.id, intervention.id), { ...intervention, status: 'failed', errorCode: 'JOB_FAILED', updatedAt: iso(ctx), version: intervention.version + 1 });
          await audit(ctx, { workspaceId: workspace.id, system: true, action: 'intervention.marked_failed_unknown_outcome', entityType: 'intervention', entityId: intervention.id, safeMetadata: { note: 'Outcome unknown. Check Jira before proposing again.' } });
          summary.stuckInterventions += 1;
        }
      }
      for (const job of await listAll<Job>(ctx.repo, K.jobPrefix(workspace.id), 200)) {
        if (job.status === 'running' && ctx.now().getTime() - Date.parse(job.startedAt) > STUCK_MS) {
          await ctx.repo.put(K.job(workspace.id, job.id), { ...job, status: 'failed', safeError: 'JOB_FAILED', finishedAt: iso(ctx), updatedAt: iso(ctx), version: job.version + 1, schemaVersion: SCHEMA_VERSION });
        }
      }
    } catch (error) {
      summary.errors += 1;
      ctx.log.warn('reconcile workspace failed', { workspaceId: workspace.id, code: error instanceof AppError ? error.code : 'JOB_FAILED' });
    }
  }
  await ctx.repo.put(K.reconcileCursor, { cursor: page.nextCursor });
  return summary;
}


