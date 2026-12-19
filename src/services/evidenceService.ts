import { AppError } from '../domain/errors';
import { assessAssumption } from '../domain/assessment';
import { transition } from '../domain/lifecycle';
import { diffAgainstSource, looksLikeInjection, safeHttpUrl, sanitizeText, sha256, type SourceDiff } from '../domain/text';
import { SCHEMA_VERSION, type Assumption, type AssessmentSnapshot, type Evidence, type Freshness, type Page, type SourceRef } from '../domain/types';
import { updateVersioned } from '../ports/repository';
import { assertOwned, authorize } from './access';
import { loadAssumption, evidenceForAssumption } from './assumptionService';
import { audit } from './audit';
import { iso, type Ctx } from './context';
import { K } from './keys';
import { filteredPage } from './paging';
import { parse, schemas } from './validation';

export type ViewerAccess = 'accessible' | 'inaccessible' | 'unknown' | 'not_applicable';

/** Evidence as shown to a user. Cached content is withheld when access is lost or cannot be confirmed. */
export interface EvidenceView extends Omit<Evidence, 'title' | 'excerpt'> {
  title: string | null;
  excerpt: string | null;
  viewerAccess: ViewerAccess;
  contentWithheldReason: string | null;
}

const isRemote = (e: Evidence): boolean => e.sourceRef.provider === 'jira' || e.sourceRef.provider === 'confluence';

async function probeAsViewer(ctx: Ctx, e: Evidence): Promise<ViewerAccess> {
  if (!isRemote(e)) return 'not_applicable';
  try {
    if (e.sourceRef.provider === 'jira') return (await ctx.ports.jira.getIssue(e.sourceRef.objectId)) ? 'accessible' : 'inaccessible';
    return (await ctx.ports.confluence.getPage(e.sourceRef.objectId)) ? 'accessible' : 'inaccessible';
  } catch (error) {
    if (error instanceof AppError && error.code === 'SOURCE_ACCESS_LOST') return 'inaccessible';
    return 'unknown';
  }
}

export function toView(e: Evidence, viewerAccess: ViewerAccess): EvidenceView {
  let withheld: string | null = null;
  if (e.freshnessState === 'access_lost') withheld = 'Source access was lost. Cached content is not shown as current evidence.';
  else if (e.freshnessState === 'source_deleted') withheld = 'The source was deleted. Cached content is not shown as current evidence.';
  else if (viewerAccess === 'inaccessible') withheld = 'You do not have access to the source, so its content is not shown.';
  else if (viewerAccess === 'unknown') withheld = 'Access to the source could not be confirmed. Content is withheld until it can be.';
  return { ...e, title: withheld && isRemote(e) ? null : e.title, excerpt: withheld ? null : e.excerpt, viewerAccess, contentWithheldReason: withheld };
}

async function mapLimited<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

export async function createEvidence(ctx: Ctx, payload: unknown): Promise<Evidence> {
  const input = parse(schemas.evidenceCreate, payload);
  await authorize(ctx, input.workspaceId, 'contribute');
  const assumption = await loadAssumption(ctx, input.workspaceId, input.assumptionId);
  if (assumption.lifecycleState === 'retired') throw new AppError('CONFLICT_VERSION', 'Cannot add evidence to a retired assumption.');
  const now = iso(ctx);
  let sourceRef: SourceRef;
  let sourceVersion: string | null = null;
  let sourceUpdatedAt: string | null = null;
  let contentHash: string | null = null;
  if (input.provider === 'jira' || input.provider === 'confluence') {
    if (!input.objectId) throw new AppError('VALIDATION_ERROR', 'A source object ID is required for Jira or Confluence evidence.');
    // Real, authorised read as the current user. A user cannot attach a source they cannot see.
    if (input.provider === 'jira') {
      const issue = await ctx.ports.jira.getIssue(input.objectId);
      if (!issue) throw new AppError('SOURCE_ACCESS_LOST', 'The Jira issue was not found or you cannot access it.');
      sourceVersion = issue.updated;
      sourceUpdatedAt = issue.updated;
      contentHash = sha256(`${issue.summary}|${issue.status}|${issue.bodyText}`);
      sourceRef = { provider: 'jira', cloudId: null, containerId: issue.projectKey, objectId: issue.key, objectType: 'issue', canonicalUrl: issue.canonicalUrl, version: issue.updated, lastModifiedAt: issue.updated, excerptLocator: null };
    } else {
      const page = await ctx.ports.confluence.getPage(input.objectId);
      if (!page) throw new AppError('SOURCE_ACCESS_LOST', 'The Confluence page was not found or you cannot access it.');
      sourceVersion = String(page.versionNumber);
      sourceUpdatedAt = page.updated;
      contentHash = sha256(`${page.title}|${page.bodyText}`);
      sourceRef = { provider: 'confluence', cloudId: null, containerId: page.spaceId, objectId: page.id, objectType: 'page', canonicalUrl: page.canonicalUrl, version: String(page.versionNumber), lastModifiedAt: page.updated, excerptLocator: null };
    }
  } else {
    const url = input.sourceUrl ? safeHttpUrl(input.sourceUrl) : null;
    if (input.sourceUrl && !url) throw new AppError('VALIDATION_ERROR', 'Source URL must be a valid http(s) URL without credentials.');
    sourceRef = { provider: 'manual', cloudId: null, containerId: null, objectId: ctx.newId('manual'), objectType: 'manual_entry', canonicalUrl: url ?? '', version: null, lastModifiedAt: null, excerptLocator: null };
  }
  const excerpt = sanitizeText(input.excerpt, 1200);
  const id = ctx.newId('ev');
  const evidence: Evidence = {
    id,
    workspaceId: input.workspaceId,
    assumptionId: input.assumptionId,
    title: sanitizeText(input.title, 160),
    excerpt,
    polarity: input.polarity,
    reviewState: 'unreviewed',
    sourceRef,
    sourceVersion,
    sourceUpdatedAt,
    observedAt: input.observedAt ?? now,
    capturedAt: now,
    capturedBy: ctx.accountId,
    extractionMethod: 'manual',
    freshnessState: isRemote({ sourceRef } as Evidence) ? 'current' : 'unknown',
    reviewerRef: null,
    reviewedAt: null,
    reviewRationale: null,
    supersedesEvidenceId: null,
    suspectedInjection: looksLikeInjection(excerpt),
    contentHash,
    changeDetectedAt: null,
    createdAt: now,
    updatedAt: now,
    version: 1,
    schemaVersion: SCHEMA_VERSION
  };
  await persistEvidence(ctx, evidence);
  await audit(ctx, { workspaceId: input.workspaceId, action: 'evidence.created', entityType: 'evidence', entityId: id, afterVersion: 1, safeMetadata: { provider: sourceRef.provider, polarity: evidence.polarity } });
  return evidence;
}

export async function persistEvidence(ctx: Ctx, evidence: Evidence): Promise<void> {
  await ctx.repo.put(K.evidence(evidence.workspaceId, evidence.id), evidence);
  await ctx.repo.put(K.evidenceLink(evidence.workspaceId, evidence.assumptionId, evidence.id), { evidenceId: evidence.id });
  if (isRemote(evidence)) await ctx.repo.put(K.evidenceBySource(evidence.workspaceId, evidence.sourceRef.provider, evidence.sourceRef.objectId, evidence.id), { evidenceId: evidence.id });
}

export async function listEvidence(ctx: Ctx, payload: unknown): Promise<Page<EvidenceView>> {
  const input = parse(schemas.evidenceList, payload);
  await authorize(ctx, input.workspaceId, 'read');
  const prefix = input.assumptionId ? K.evidenceLinkPrefix(input.workspaceId, input.assumptionId) : K.evidencePrefix(input.workspaceId);
  const predicate = (e: Evidence): boolean =>
    (input.reviewState ? e.reviewState === input.reviewState : true) && (input.freshness ? e.freshnessState === input.freshness : true);
  let items: Evidence[];
  let nextCursor: string | null;
  if (input.assumptionId) {
    const page = await filteredPage<{ evidenceId: string }>(ctx.repo, prefix, { cursor: input.cursor ?? null, limit: input.limit }, () => true);
    const loaded = await Promise.all(page.items.map(l => ctx.repo.get<Evidence>(K.evidence(input.workspaceId, l.evidenceId))));
    items = loaded.filter((e): e is Evidence => e !== undefined && e.workspaceId === input.workspaceId && predicate(e));
    nextCursor = page.nextCursor;
  } else {
    const page = await filteredPage<Evidence>(ctx.repo, prefix, { cursor: input.cursor ?? null, limit: input.limit }, e => e.workspaceId === input.workspaceId && predicate(e));
    items = page.items;
    nextCursor = page.nextCursor;
  }
  // Per-viewer source access: Jira/Confluence content is only shown to users who can currently see the source.
  const views = await mapLimited(items, 5, async e => toView(e, e.freshnessState === 'access_lost' || e.freshnessState === 'source_deleted' ? 'inaccessible' : await probeAsViewer(ctx, e)));
  return { items: views, nextCursor };
}

export interface ReviewResult {
  evidence: Evidence;
  assessment: AssessmentSnapshot;
  assumption: Assumption;
  autoChallenged: boolean;
}

export async function reviewEvidence(ctx: Ctx, payload: unknown): Promise<ReviewResult> {
  const input = parse(schemas.evidenceReview, payload);
  await authorize(ctx, input.workspaceId, 'review');
  assertOwned(await ctx.repo.get<Evidence>(K.evidence(input.workspaceId, input.evidenceId)), input.workspaceId, 'Evidence');
  const updated = await updateVersioned<Evidence>(ctx.repo, K.evidence(input.workspaceId, input.evidenceId), input.expectedVersion, current => {
    if (current.reviewState !== 'unreviewed' && current.reviewState !== 'verified') {
      throw new AppError('CONFLICT_VERSION', `Evidence that is ${current.reviewState} cannot be reviewed again.`);
    }
    return {
      ...current,
      reviewState: input.reviewState,
      reviewerRef: ctx.accountId,
      reviewedAt: iso(ctx),
      reviewRationale: input.rationale,
      supersedesEvidenceId: current.supersedesEvidenceId,
      updatedAt: iso(ctx),
      version: current.version + 1
    };
  });
  await audit(ctx, { workspaceId: input.workspaceId, action: `evidence.${input.reviewState}`, entityType: 'evidence', entityId: updated.id, beforeVersion: input.expectedVersion, afterVersion: updated.version, rationale: input.rationale });
  const { assumption, assessment, autoChallenged } = await recomputeAssumption(ctx, input.workspaceId, updated.assumptionId);
  return { evidence: updated, assessment, assumption, autoChallenged };
}

/**
 * Recalculate the deterministic assessment and apply the only automated lifecycle effect:
 * a verified contradiction moves an active assumption to challenged. Invalidation is never automatic.
 * Stale-only evidence sets reviewRequired instead of changing lifecycle.
 */
export async function recomputeAssumption(ctx: Ctx, workspaceId: string, assumptionId: string): Promise<{ assumption: Assumption; assessment: AssessmentSnapshot; autoChallenged: boolean }> {
  const evidence = await evidenceForAssumption(ctx, workspaceId, assumptionId);
  const assessment = assessAssumption(evidence);
  let assumption = await loadAssumption(ctx, workspaceId, assumptionId);
  let autoChallenged = false;
  const wantsChallenge = assessment.state === 'challenged' && (assumption.lifecycleState === 'active' || assumption.lifecycleState === 'reinstated');
  const wantsReview = assessment.state === 'needs_review' && assumption.lifecycleState !== 'retired' && !assumption.reviewRequired;
  if (wantsChallenge || wantsReview) {
    assumption = await updateVersioned<Assumption>(ctx.repo, K.assumption(workspaceId, assumptionId), assumption.version, current => {
      if (wantsChallenge && (current.lifecycleState === 'active' || current.lifecycleState === 'reinstated')) {
        return transition(current, 'challenged', 'system', 'Verified contradicting evidence recorded. Review required.', { automated: true, now: iso(ctx) });
      }
      return { ...current, reviewRequired: true, reviewReason: 'All verified evidence is stale or inaccessible.', updatedAt: iso(ctx), version: current.version + 1 };
    });
    autoChallenged = wantsChallenge;
    await audit(ctx, {
      workspaceId,
      system: true,
      action: wantsChallenge ? 'assumption.auto_challenged' : 'assumption.review_required',
      entityType: 'assumption',
      entityId: assumptionId,
      afterVersion: assumption.version,
      rationale: assessment.reasons[0] ?? null,
      safeMetadata: { assessment: assessment.state }
    });
  }
  return { assumption, assessment, autoChallenged };
}

/** Re-check the source as the calling user and persist freshness. Requires review permission. */
export async function recheckEvidence(ctx: Ctx, payload: unknown): Promise<Evidence> {
  const input = parse(schemas.evidenceRecheck, payload);
  await authorize(ctx, input.workspaceId, 'review');
  const evidence = assertOwned(await ctx.repo.get<Evidence>(K.evidence(input.workspaceId, input.evidenceId)), input.workspaceId, 'Evidence');
  if (!isRemote(evidence)) throw new AppError('VALIDATION_ERROR', 'Manual evidence has no source to re-check.');
  let freshness: Freshness = 'current';
  let version: string | null = evidence.sourceVersion;
  let updatedAt: string | null = evidence.sourceUpdatedAt;
  let hash: string | null = evidence.contentHash;
  try {
    if (evidence.sourceRef.provider === 'jira') {
      const issue = await ctx.ports.jira.getIssue(evidence.sourceRef.objectId);
      if (!issue) freshness = 'access_lost';
      else {
        version = issue.updated;
        updatedAt = issue.updated;
        hash = sha256(`${issue.summary}|${issue.status}|${issue.bodyText}`);
        if (hash !== evidence.contentHash || version !== evidence.sourceVersion) freshness = 'stale';
      }
    } else {
      const page = await ctx.ports.confluence.getPage(evidence.sourceRef.objectId);
      if (!page) freshness = 'access_lost';
      else if (page.status === 'trashed' || page.status === 'deleted') freshness = 'source_deleted';
      else {
        version = String(page.versionNumber);
        updatedAt = page.updated;
        hash = sha256(`${page.title}|${page.bodyText}`);
        if (hash !== evidence.contentHash || version !== evidence.sourceVersion) freshness = 'stale';
      }
    }
  } catch (error) {
    if (error instanceof AppError && error.code === 'SOURCE_ACCESS_LOST') freshness = 'access_lost';
    else throw error;
  }
  const updated = await updateVersioned<Evidence>(ctx.repo, K.evidence(input.workspaceId, evidence.id), evidence.version, current => ({
    ...current,
    freshnessState: freshness,
    // The captured version/hash stay as captured so the difference remains visible to reviewers.
    changeDetectedAt: freshness === 'stale' ? (current.changeDetectedAt ?? iso(ctx)) : current.changeDetectedAt,
    sourceUpdatedAt: updatedAt,
    updatedAt: iso(ctx),
    version: current.version + 1
  }));
  void version;
  void hash;
  await audit(ctx, { workspaceId: input.workspaceId, action: 'evidence.rechecked', entityType: 'evidence', entityId: evidence.id, beforeVersion: evidence.version, afterVersion: updated.version, safeMetadata: { freshness } });
  await recomputeAssumption(ctx, input.workspaceId, evidence.assumptionId);
  return updated;
}

export interface EvidenceDiffResult {
  evidenceId: string;
  capturedAt: string;
  capturedVersion: string | null;
  currentVersion: string | null;
  contentChanged: boolean;
  diff: SourceDiff | null;
  unavailable: 'manual_source' | 'inaccessible' | 'source_unavailable' | null;
}

/**
 * Source diff for a reviewer: compares the captured excerpt with what the signed-in user can read right now.
 * Nothing is persisted and nothing is shown if the user cannot access the source.
 */
export async function diffEvidence(ctx: Ctx, payload: unknown): Promise<EvidenceDiffResult> {
  const input = parse(schemas.evidenceDiff, payload);
  await authorize(ctx, input.workspaceId, 'read');
  const e = assertOwned(await ctx.repo.get<Evidence>(K.evidence(input.workspaceId, input.evidenceId)), input.workspaceId, 'Evidence');
  const base = { evidenceId: e.id, capturedAt: e.capturedAt, capturedVersion: e.sourceVersion };
  if (!isRemote(e)) return { ...base, currentVersion: null, contentChanged: false, diff: null, unavailable: 'manual_source' };
  try {
    let text: string | null = null;
    let currentVersion: string | null = null;
    let hash: string | null = null;
    if (e.sourceRef.provider === 'jira') {
      const issue = await ctx.ports.jira.getIssue(e.sourceRef.objectId);
      if (issue) {
        text = `${issue.summary}. ${issue.bodyText}`;
        currentVersion = issue.updated;
        hash = sha256(`${issue.summary}|${issue.status}|${issue.bodyText}`);
      }
    } else {
      const page = await ctx.ports.confluence.getPage(e.sourceRef.objectId);
      if (page) {
        text = `${page.title}. ${page.bodyText}`;
        currentVersion = String(page.versionNumber);
        hash = sha256(`${page.title}|${page.bodyText}`);
      }
    }
    if (text === null) return { ...base, currentVersion: null, contentChanged: false, diff: null, unavailable: 'inaccessible' };
    return { ...base, currentVersion, contentChanged: e.contentHash !== null && hash !== e.contentHash, diff: diffAgainstSource(e.excerpt, text), unavailable: null };
  } catch (error) {
    if (error instanceof AppError && error.code === 'SOURCE_ACCESS_LOST') return { ...base, currentVersion: null, contentChanged: false, diff: null, unavailable: 'inaccessible' };
    return { ...base, currentVersion: null, contentChanged: false, diff: null, unavailable: 'source_unavailable' };
  }
}

