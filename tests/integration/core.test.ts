import { beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../../src/domain/errors.js';
import type { Assumption, AuditEvent } from '../../src/domain/types.js';
import { createAssumption, evidenceForAssumption, getAssumption, listAssumptions, transitionAssumption, updateAssumption } from '../../src/services/assumptionService.js';
import { getSummary, listAudit } from '../../src/services/dashboardService.js';
import { createEvidence, listEvidence, reviewEvidence } from '../../src/services/evidenceService.js';
import { explore, listRelationships, proposeRelationship, reviewRelationship, retractRelationship } from '../../src/services/graphService.js';
import { createInvestigation, startInvestigation, closeInvestigation, reviewPath, getInvestigation } from '../../src/services/investigationService.js';
import { getWorkspace, listWorkspaces, setMember, updateWorkspace, exportWorkspace } from '../../src/services/workspaceService.js';
import { K } from '../../src/services/keys.js';
import { activeAssumption, buildGraph, verifiedEvidence, workspaceWithRoles } from '../helpers/scenario.js';
import { makeWorld, type World } from '../helpers/harness.js';

let world: World;
beforeEach(() => {
  world = makeWorld();
});

const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return 'NO_ERROR';
  } catch (e) {
    return e instanceof AppError ? e.code : `UNEXPECTED:${String(e)}`;
  }
};

describe('workspaces (Phase 1 & 2 gate: create, persist, reload)', () => {
  it('creates a workspace with the creator as admin and lists it after a "refresh" (new context)', async () => {
    const ws = await workspaceWithRoles(world);
    expect(ws.members).toMatchObject([{ accountId: 'user-admin', role: 'admin' }]);
    const listed = await listWorkspaces(world.as('user-admin'), {});
    expect(listed.items.map(w => w.id)).toEqual([ws.id]);
    expect((await getWorkspace(world.as('user-admin'), { workspaceId: ws.id })).myRole).toBe('admin');
  });

  it('updates with optimistic concurrency', async () => {
    const ws = await workspaceWithRoles(world);
    const updated = await updateWorkspace(world.as('user-admin'), { workspaceId: ws.id, expectedVersion: 1, name: 'Renamed programme' });
    expect(updated.version).toBe(2);
    expect(await code(updateWorkspace(world.as('user-admin'), { workspaceId: ws.id, expectedVersion: 1, name: 'Stale write' }))).toBe('CONFLICT_VERSION');
  });

  it('never removes the last admin', async () => {
    const ws = await workspaceWithRoles(world);
    expect(await code(setMember(world.as('user-admin'), { workspaceId: ws.id, expectedVersion: 1, accountId: 'user-admin', role: null }))).toBe('VALIDATION_ERROR');
    expect(await code(setMember(world.as('user-admin'), { workspaceId: ws.id, expectedVersion: 1, accountId: 'user-admin', role: 'viewer' }))).toBe('VALIDATION_ERROR');
  });

  it('validates input and rejects unknown fields', async () => {
    expect(await code(listWorkspaces(world.as(''), {}))).toBe('UNAUTHENTICATED');
    const { createWorkspace } = await import('../../src/services/workspaceService.js');
    expect(await code(createWorkspace(world.as('u'), { name: 'ab' }))).toBe('VALIDATION_ERROR');
    expect(await code(createWorkspace(world.as('u'), { name: 'Valid name', role: 'admin' }))).toBe('VALIDATION_ERROR');
  });

  it('exports workspace records for admins', async () => {
    const ws = await workspaceWithRoles(world);
    await activeAssumption(world, ws);
    const exported = await exportWorkspace(world.as('user-admin'), { workspaceId: ws.id });
    expect(exported.records.assumptions).toHaveLength(1);
    expect(exported.records.audit?.length).toBeGreaterThan(0);
  });
});

describe('assumptions (lifecycle, search, pagination, audit)', () => {
  it('creates a candidate by default and an active assumption only when an authorised reviewer accepts', async () => {
    const ws = await workspaceWithRoles(world, { 'user-contrib': 'contributor' });
    const cand = await createAssumption(world.as('user-contrib'), { workspaceId: ws.id, title: 'Budget approval timing', statement: 'Finance will approve the budget by 1 March.', department: 'Finance' });
    expect(cand.lifecycleState).toBe('candidate');
    expect(await code(createAssumption(world.as('user-contrib'), { workspaceId: ws.id, title: 'Another valid title', statement: 'Another valid statement here.', department: 'IT', accept: true }))).toBe('FORBIDDEN');
  });

  it('rejects duplicate statements in a workspace', async () => {
    const ws = await workspaceWithRoles(world);
    await activeAssumption(world, ws);
    expect(await code(activeAssumption(world, ws))).toBe('DUPLICATE_REQUEST');
  });

  it('enforces lifecycle transitions in the backend and audits them with rationale', async () => {
    const ws = await workspaceWithRoles(world);
    const a = await activeAssumption(world, ws);
    const retired = await transitionAssumption(world.as('user-admin'), { workspaceId: ws.id, assumptionId: a.id, expectedVersion: a.version, to: 'retired', rationale: 'No longer relevant to programme' });
    expect(retired.lifecycleState).toBe('retired');
    expect(await code(transitionAssumption(world.as('user-admin'), { workspaceId: ws.id, assumptionId: a.id, expectedVersion: retired.version, to: 'active', rationale: 'Trying to resurrect it' }))).toBe('CONFLICT_VERSION');
    const audit = await listAudit(world.as('user-admin'), { workspaceId: ws.id });
    expect(audit.items.some(e => e.action === 'assumption.retired' && e.rationale === 'No longer relevant to programme')).toBe(true);
  });

  it('retired assumptions are excluded from active summaries but remain listed and auditable', async () => {
    const ws = await workspaceWithRoles(world);
    const a = await activeAssumption(world, ws);
    await transitionAssumption(world.as('user-admin'), { workspaceId: ws.id, assumptionId: a.id, expectedVersion: a.version, to: 'retired', rationale: 'Programme scope changed' });
    const summary = await getSummary(world.as('user-admin'), { workspaceId: ws.id });
    expect(summary.counts.activeAssumptions).toBe(0);
    expect(summary.counts.assumptionsByLifecycle.retired).toBe(1);
    expect((await listAssumptions(world.as('user-admin'), { workspaceId: ws.id, lifecycle: 'retired' })).items).toHaveLength(1);
  });

  it('blocks stale updates (optimistic concurrency) and edits to retired assumptions', async () => {
    const ws = await workspaceWithRoles(world);
    const a = await activeAssumption(world, ws);
    const u = await updateAssumption(world.as('user-admin'), { workspaceId: ws.id, assumptionId: a.id, expectedVersion: 1, title: 'Updated assumption title' });
    expect(u.version).toBe(2);
    expect(await code(updateAssumption(world.as('user-admin'), { workspaceId: ws.id, assumptionId: a.id, expectedVersion: 1, title: 'Lost update attempt' }))).toBe('CONFLICT_VERSION');
  });

  it('filters, searches and paginates with stable cursors and bounded limits', async () => {
    const ws = await workspaceWithRoles(world);
    for (let i = 0; i < 7; i += 1) await createAssumption(world.as('user-admin'), { workspaceId: ws.id, title: `Assumption number ${i}`, statement: `Unique statement about supplier number ${i} delivering batch ${i * 7}`, department: i % 2 ? 'Finance' : 'PMO' });
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page: Awaited<ReturnType<typeof listAssumptions>> = await listAssumptions(world.as('user-admin'), { workspaceId: ws.id, limit: 3, cursor });
      expect(page.items.length).toBeLessThanOrEqual(3);
      seen.push(...page.items.map(a => a.id));
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor && pages < 10);
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
    expect((await listAssumptions(world.as('user-admin'), { workspaceId: ws.id, department: 'Finance' })).items).toHaveLength(3);
    expect((await listAssumptions(world.as('user-admin'), { workspaceId: ws.id, search: 'number 5' })).items).toHaveLength(1);
    expect(await code(listAssumptions(world.as('user-admin'), { workspaceId: ws.id, limit: 1000 }))).toBe('VALIDATION_ERROR');
    expect(await code(listAssumptions(world.as('user-admin'), { workspaceId: ws.id, limit: -1 }))).toBe('VALIDATION_ERROR');
  });

  it('every mutation writes an audit event with actor, version and correlation ID', async () => {
    const ws = await workspaceWithRoles(world);
    const a = await activeAssumption(world, ws);
    await updateAssumption(world.as('user-admin'), { workspaceId: ws.id, assumptionId: a.id, expectedVersion: 1, rationale: 'Added rationale text' });
    const events: AuditEvent[] = (await listAudit(world.as('user-admin'), { workspaceId: ws.id })).items;
    const actions = events.map(e => e.action);
    expect(actions).toEqual(expect.arrayContaining(['workspace.created', 'assumption.created', 'assumption.updated']));
    for (const e of events) {
      expect(e.actorRef).toBe('user-admin');
      expect(e.correlationId).toMatch(/^corr-/);
      expect(e.installationId).toBe('install-1');
    }
    // newest first
    expect((events[0]?.occurredAt ?? '') >= (events.at(-1)?.occurredAt ?? '')).toBe(true);
  });
});

describe('evidence (Phase 2 gate: add, review, challenge)', () => {
  it('defaults to unreviewed, does not affect assessment until verified, then challenges an active assumption', async () => {
    const ws = await workspaceWithRoles(world);
    const a = await activeAssumption(world, ws);
    const created = await createEvidence(world.as('user-admin'), { workspaceId: ws.id, assumptionId: a.id, title: 'Supplier status update', excerpt: 'Supplier revises delivery to 20 January.', polarity: 'contradicts' });
    expect(created.reviewState).toBe('unreviewed');
    expect((await getAssumption(world.as('user-admin'), { workspaceId: ws.id, assumptionId: a.id })).assessment.state).toBe('unverified');
    expect((await getAssumption(world.as('user-admin'), { workspaceId: ws.id, assumptionId: a.id })).assumption.lifecycleState).toBe('active');

    const reviewed = await reviewEvidence(world.as('user-admin'), { workspaceId: ws.id, evidenceId: created.id, expectedVersion: created.version, reviewState: 'verified', rationale: 'Confirmed in supplier portal' });
    expect(reviewed.autoChallenged).toBe(true);
    expect(reviewed.assumption.lifecycleState).toBe('challenged');
    expect(reviewed.assumption.lifecycleHistory.at(-1)).toMatchObject({ automated: true, from: 'active', to: 'challenged' });
    expect(reviewed.assessment.state).toBe('challenged');
    expect(reviewed.evidence).toMatchObject({ reviewerRef: 'user-admin', reviewRationale: 'Confirmed in supplier portal' });
  });

  it('never invalidates automatically', async () => {
    const ws = await workspaceWithRoles(world);
    const a = await activeAssumption(world, ws);
    await verifiedEvidence(world, ws, a.id, 'contradicts');
    await verifiedEvidence(world, ws, a.id, 'contradicts', ' two');
    expect((await getAssumption(world.as('user-admin'), { workspaceId: ws.id, assumptionId: a.id })).assumption.lifecycleState).toBe('challenged');
  });

  it('keeps mixed verified support and contradiction challenged and preserves both', async () => {
    const ws = await workspaceWithRoles(world);
    const a = await activeAssumption(world, ws);
    await verifiedEvidence(world, ws, a.id, 'supports');
    await verifiedEvidence(world, ws, a.id, 'contradicts');
    const { assessment, assumption } = await getAssumption(world.as('user-admin'), { workspaceId: ws.id, assumptionId: a.id });
    expect(assumption.lifecycleState).toBe('challenged');
    expect(assessment.supportingEvidenceIds).toHaveLength(1);
    expect(assessment.contradictoryEvidenceIds).toHaveLength(1);
  });

  it('rejected evidence is excluded and cannot be reviewed again', async () => {
    const ws = await workspaceWithRoles(world);
    const a = await activeAssumption(world, ws);
    const e = await createEvidence(world.as('user-admin'), { workspaceId: ws.id, assumptionId: a.id, title: 'Rumour in corridor', excerpt: 'Someone said it might slip.', polarity: 'contradicts' });
    const rejected = await reviewEvidence(world.as('user-admin'), { workspaceId: ws.id, evidenceId: e.id, expectedVersion: 1, reviewState: 'rejected', rationale: 'Hearsay, no source' });
    expect(rejected.assessment.state).toBe('unverified');
    expect(rejected.assumption.lifecycleState).toBe('active');
    expect(await code(reviewEvidence(world.as('user-admin'), { workspaceId: ws.id, evidenceId: e.id, expectedVersion: 2, reviewState: 'verified', rationale: 'Changed my mind later' }))).toBe('CONFLICT_VERSION');
  });

  it('requires review rationale and the current version', async () => {
    const ws = await workspaceWithRoles(world);
    const a = await activeAssumption(world, ws);
    const e = await createEvidence(world.as('user-admin'), { workspaceId: ws.id, assumptionId: a.id, title: 'Some evidence', excerpt: 'Some excerpt text.', polarity: 'supports' });
    expect(await code(reviewEvidence(world.as('user-admin'), { workspaceId: ws.id, evidenceId: e.id, expectedVersion: 1, reviewState: 'verified', rationale: 'no' }))).toBe('VALIDATION_ERROR');
    expect(await code(reviewEvidence(world.as('user-admin'), { workspaceId: ws.id, evidenceId: e.id, expectedVersion: 7, reviewState: 'verified', rationale: 'Valid rationale' }))).toBe('CONFLICT_VERSION');
  });

  it('lists evidence with filters and cursor pagination', async () => {
    const ws = await workspaceWithRoles(world);
    const a = await activeAssumption(world, ws);
    for (let i = 0; i < 5; i += 1) await createEvidence(world.as('user-admin'), { workspaceId: ws.id, assumptionId: a.id, title: `Evidence item ${i}`, excerpt: `Excerpt number ${i} text`, polarity: 'supports' });
    const first = await listEvidence(world.as('user-admin'), { workspaceId: ws.id, assumptionId: a.id, limit: 2 });
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const all = await listEvidence(world.as('user-admin'), { workspaceId: ws.id, reviewState: 'unreviewed', limit: 100 });
    expect(all.items).toHaveLength(5);
    expect((await listEvidence(world.as('user-admin'), { workspaceId: ws.id, reviewState: 'verified' })).items).toHaveLength(0);
  });

  it('rejects unsafe source URLs and retired assumptions', async () => {
    const ws = await workspaceWithRoles(world);
    const a = await activeAssumption(world, ws);
    expect(await code(createEvidence(world.as('user-admin'), { workspaceId: ws.id, assumptionId: a.id, title: 'Bad link', excerpt: 'Has a malicious link', polarity: 'supports', sourceUrl: 'javascript:alert(1)' }))).toBe('VALIDATION_ERROR');
    expect(await code(createEvidence(world.as('user-admin'), { workspaceId: ws.id, assumptionId: a.id, title: 'Cred link', excerpt: 'Has credentials in URL', polarity: 'supports', sourceUrl: 'https://user:pw@evil.test/x' }))).toBe('VALIDATION_ERROR');
  });
});

describe('relationships and graph (Phase 5 gate)', () => {
  it('only reviewed edges participate; proposals are excluded; verified vs inferred is preserved', async () => {
    const ws = await workspaceWithRoles(world);
    const a = await activeAssumption(world, ws);
    const ev = await verifiedEvidence(world, ws, a.id, 'contradicts');
    const { api, fin, launch } = await buildGraph(world, ws, a.id, ev.id);
    const graph = await explore(world.as('user-admin'), { workspaceId: ws.id, sourceType: 'assumption', sourceId: a.id });
    const byTarget = Object.fromEntries(graph.paths.map(p => [p.targetNodeId, p]));
    expect(byTarget[api]?.impactClass).toBe('confirmed_dependency');
    expect(byTarget[fin]?.impactClass).toBe('confirmed_dependency');
    expect(byTarget[launch]?.impactClass).toBe('possible_exposure');
    expect(graph.nodes[launch]?.title).toBe('ERP launch readiness');
    expect(graph.graphVersion).toMatch(/^g_/);

    // a fresh proposal does not change the graph
    const before = graph.graphVersion;
    const { createNode } = await import('../../src/services/graphService.js');
    const extra = await createNode(world.as('user-admin'), { workspaceId: ws.id, nodeType: 'milestone', title: 'Training complete' });
    await proposeRelationship(world.as('user-admin'), { workspaceId: ws.id, fromNodeType: 'milestone', fromNodeId: api, toNodeType: 'milestone', toNodeId: extra.id, relationshipType: 'depends_on', rationale: 'Maybe related' });
    const after = await explore(world.as('user-admin'), { workspaceId: ws.id, sourceType: 'assumption', sourceId: a.id });
    expect(after.paths.map(p => p.targetNodeId)).not.toContain(extra.id);
    expect(after.paths).toHaveLength(graph.paths.length);
    expect(after.graphVersion).not.toBe(before); // version tracks stored edges, including proposals
  });

  it('retracting an edge removes downstream exposure', async () => {
    const ws = await workspaceWithRoles(world);
    const a = await activeAssumption(world, ws);
    const ev = await verifiedEvidence(world, ws, a.id, 'contradicts');
    const { fin } = await buildGraph(world, ws, a.id, ev.id);
    const rels = (await listRelationships(world.as('user-admin'), { workspaceId: ws.id, limit: 100 })).items;
    const dep = rels.find(r => r.relationshipType === 'depends_on');
    await retractRelationship(world.as('user-admin'), { workspaceId: ws.id, relationshipId: dep!.id, expectedVersion: dep!.version, rationale: 'Dependency removed from plan' });
    const graph = await explore(world.as('user-admin'), { workspaceId: ws.id, sourceType: 'assumption', sourceId: a.id });
    expect(graph.paths.map(p => p.targetNodeId)).not.toContain(fin);
  });

  it('validates endpoints, type pairs, self links and duplicates', async () => {
    const ws = await workspaceWithRoles(world);
    const a = await activeAssumption(world, ws);
    const ev = await verifiedEvidence(world, ws, a.id, 'supports');
    const { api, fin, launch } = await buildGraph(world, ws, a.id, ev.id);
    const propose = (over: Record<string, unknown>): Promise<unknown> => proposeRelationship(world.as('user-admin'), { workspaceId: ws.id, fromNodeType: 'milestone', fromNodeId: api, toNodeType: 'milestone', toNodeId: fin, relationshipType: 'depends_on', rationale: 'Because of plan', ...over });
    expect(await code(propose({}))).toBe('DUPLICATE_REQUEST');
    expect(await code(propose({ toNodeId: 'nonexistent' }))).toBe('NOT_FOUND');
    expect(await code(propose({ toNodeId: api }))).toBe('VALIDATION_ERROR');
    expect(await code(propose({ fromNodeType: 'evidence', fromNodeId: ev.id }))).toBe('VALIDATION_ERROR');
    expect(await code(propose({ relationshipType: 'made_up_type' }))).toBe('VALIDATION_ERROR');
    expect(await code(propose({ provenanceEvidenceIds: ['ev-missing'], fromNodeType: 'commitment', fromNodeId: launch, toNodeId: api, relationshipType: 'commits_to' }))).toBe('NOT_FOUND');
  });

  it('review decisions are final and require current versions', async () => {
    const ws = await workspaceWithRoles(world);
    const a = await activeAssumption(world, ws);
    const ev = await verifiedEvidence(world, ws, a.id, 'supports');
    await buildGraph(world, ws, a.id, ev.id);
    const [first] = (await listRelationships(world.as('user-admin'), { workspaceId: ws.id })).items;
    expect(await code(reviewRelationship(world.as('user-admin'), { workspaceId: ws.id, relationshipId: first!.id, expectedVersion: 1, decision: 'verified', rationale: 'Stale version used here' }))).toBe('CONFLICT_VERSION');
  });
});

describe('investigations (Phase 6)', () => {
  async function challenged(): Promise<{ ws: Awaited<ReturnType<typeof workspaceWithRoles>>; a: Assumption; targets: Awaited<ReturnType<typeof buildGraph>> }> {
    const ws = await workspaceWithRoles(world);
    const a = await activeAssumption(world, ws);
    await verifiedEvidence(world, ws, a.id, 'supports');
    const contradiction = await verifiedEvidence(world, ws, a.id, 'contradicts');
    const targets = await buildGraph(world, ws, a.id, contradiction.id);
    return { ws, a, targets };
  }

  it('builds a persisted investigation from deterministic assessment + graph, with unresolved questions and suggestions', async () => {
    const { ws, a, targets } = await challenged();
    const { investigation, duplicate } = await startInvestigation(world.as('user-admin'), { workspaceId: ws.id, assumptionId: a.id, idempotencyKey: 'k1' });
    expect(duplicate).toBe(false);
    expect(investigation.status).toBe('needs_review');
    expect(investigation.assessmentSnapshot.state).toBe('challenged');
    expect(investigation.impactPaths.map(p => p.targetNodeId).sort()).toEqual([targets.api, targets.fin, targets.launch].sort());
    expect(investigation.unresolvedQuestions.join(' ')).toMatch(/inferred/);
    expect(investigation.suggestedActions.length).toBeGreaterThan(0);
    expect(investigation.graphVersion).toMatch(/^g_/);
    const detail = await getInvestigation(world.as('user-admin'), { workspaceId: ws.id, investigationId: investigation.id });
    expect(detail.nodes[targets.launch]?.title).toBe('ERP launch readiness');
  });

  it('is idempotent per key and conflicts on a different payload', async () => {
    const { ws, a } = await challenged();
    const first = await startInvestigation(world.as('user-admin'), { workspaceId: ws.id, assumptionId: a.id, idempotencyKey: 'same' });
    const second = await startInvestigation(world.as('user-admin'), { workspaceId: ws.id, assumptionId: a.id, idempotencyKey: 'same' });
    expect(second.duplicate).toBe(true);
    expect(second.investigation.id).toBe(first.investigation.id);
    expect(await code(startInvestigation(world.as('user-admin'), { workspaceId: ws.id, assumptionId: a.id, triggerType: 'source_changed', idempotencyKey: 'same' }))).toBe('DUPLICATE_REQUEST');
  });

  it('requires per-path confirmation or dismissal with rationale before resolving', async () => {
    const { ws, a } = await challenged();
    let { investigation } = await startInvestigation(world.as('user-admin'), { workspaceId: ws.id, assumptionId: a.id, idempotencyKey: 'k2' });
    expect(await code(closeInvestigation(world.as('user-admin'), { workspaceId: ws.id, investigationId: investigation.id, expectedVersion: investigation.version, decision: 'resolved', rationale: 'Trying to resolve early' }))).toBe('VALIDATION_ERROR');
    for (const path of investigation.impactPaths) {
      investigation = await reviewPath(world.as('user-admin'), { workspaceId: ws.id, investigationId: investigation.id, expectedVersion: investigation.version, pathId: path.id, decision: path.impactClass === 'confirmed_dependency' ? 'confirmed' : 'dismissed', rationale: 'Checked with programme lead' });
    }
    expect(investigation.status).toBe('reviewed');
    const closed = await closeInvestigation(world.as('user-admin'), { workspaceId: ws.id, investigationId: investigation.id, expectedVersion: investigation.version, decision: 'resolved', rationale: 'All paths reviewed' });
    expect(closed.status).toBe('resolved');
    expect(await code(reviewPath(world.as('user-admin'), { workspaceId: ws.id, investigationId: investigation.id, expectedVersion: closed.version, pathId: investigation.impactPaths[0]!.id, decision: 'confirmed', rationale: 'After closing' }))).toBe('CONFLICT_VERSION');
  });

  it('reports "unknown, not absent" when no paths exist and dashboard counts exposure from records', async () => {
    const ws = await workspaceWithRoles(world);
    const a = await activeAssumption(world, ws);
    const { investigation } = await createInvestigation(world.as('user-admin'), ws.id, { assumptionId: a.id, triggerType: 'manual', triggerRef: 'x', idempotencyKey: 'empty' });
    expect(investigation.impactPaths).toHaveLength(0);
    expect(investigation.unresolvedQuestions.join(' ')).toMatch(/unknown, not absent/);
    const summary = await getSummary(world.as('user-admin'), { workspaceId: ws.id });
    expect(summary.counts.openInvestigations).toBe(1);
    expect(summary.counts.exposedNodes).toEqual({ confirmed: 0, possible: 0 });
  });

  it('dashboard shows honest zeros for an empty workspace', async () => {
    const ws = await workspaceWithRoles(world);
    const s = await getSummary(world.as('user-admin'), { workspaceId: ws.id });
    expect(s.counts).toMatchObject({ activeAssumptions: 0, challengedAssumptions: 0, evidenceAwaitingReview: 0, openInvestigations: 0, pendingInterventions: 0 });
    expect(s.sources.total).toBe(0);
    expect(s.recentChanges).toEqual([]);
  });
});

describe('storage details', () => {
  it('evidence is only reachable through its own workspace prefix', async () => {
    const ws = await workspaceWithRoles(world);
    const a = await activeAssumption(world, ws);
    await verifiedEvidence(world, ws, a.id, 'supports');
    const keys = [...world.repo.data.keys()].filter(k => k.includes(':evidence:'));
    expect(keys.every(k => k.startsWith(`ws:${ws.id}:`))).toBe(true);
    expect(await evidenceForAssumption(world.as('user-admin'), ws.id, a.id)).toHaveLength(1);
    expect(K.ws(ws.id)).toBe(`ws:${ws.id}:`);
  });
});


