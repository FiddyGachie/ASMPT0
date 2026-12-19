import { isActiveSummaryState } from '../domain/lifecycle';
import type { Assumption, AuditEvent, ChangeRecord, Evidence, Intervention, Investigation, SourceConnection } from '../domain/types';
import { listAll } from '../ports/repository';
import { authorize } from './access';
import type { Ctx } from './context';
import { K } from './keys';
import { filteredPage } from './paging';
import { parse, schemas } from './validation';

export interface DashboardSummary {
  workspaceId: string;
  synthetic: boolean;
  counts: {
    assumptionsByLifecycle: Record<string, number>;
    activeAssumptions: number;
    challengedAssumptions: number;
    candidateAssumptions: number;
    evidenceAwaitingReview: number;
    staleOrInaccessibleEvidence: number;
    openInvestigations: number;
    exposedNodes: { confirmed: number; possible: number };
    pendingInterventions: number;
  };
  sources: { total: number; healthy: number; failedOrStale: number; items: Pick<SourceConnection, 'id' | 'provider' | 'containerKey' | 'displayName' | 'health' | 'lastSuccessfulSyncAt' | 'lastErrorCode' | 'itemCount'>[] };
  recentChanges: ChangeRecord[];
  truncated: boolean;
}

/** Every number is computed from persisted records within hard read bounds. Empty workspaces show zeros. */
export async function getSummary(ctx: Ctx, payload: unknown): Promise<DashboardSummary> {
  const input = parse(schemas.dashboard, payload);
  const workspace = await authorize(ctx, input.workspaceId, 'read');
  const [assumptions, evidence, investigations, interventions, sources, changes] = await Promise.all([
    listAll<Assumption>(ctx.repo, K.assumptionPrefix(input.workspaceId), 1001),
    listAll<Evidence>(ctx.repo, K.evidencePrefix(input.workspaceId), 5001),
    listAll<Investigation>(ctx.repo, K.investigationPrefix(input.workspaceId), 501),
    listAll<Intervention>(ctx.repo, K.interventionPrefix(input.workspaceId), 501),
    listAll<SourceConnection>(ctx.repo, K.sourcePrefix(input.workspaceId), 100),
    ctx.repo.list<ChangeRecord>(K.changePrefix(input.workspaceId), { limit: 10 })
  ]);
  const byLifecycle: Record<string, number> = {};
  for (const a of assumptions) byLifecycle[a.lifecycleState] = (byLifecycle[a.lifecycleState] ?? 0) + 1;
  const open = investigations.filter(i => i.status === 'needs_review' || i.status === 'processing' || i.status === 'queued' || i.status === 'reviewed');
  const confirmed = new Set<string>();
  const possible = new Set<string>();
  for (const inv of open) {
    for (const p of inv.impactPaths) {
      if (p.reviewerDecision?.decision === 'dismissed') continue;
      (p.impactClass === 'confirmed_dependency' ? confirmed : possible).add(p.targetNodeId);
    }
  }
  for (const id of confirmed) possible.delete(id);
  return {
    workspaceId: input.workspaceId,
    synthetic: workspace.synthetic,
    counts: {
      assumptionsByLifecycle: byLifecycle,
      activeAssumptions: assumptions.filter(a => (a.lifecycleState === 'active' || a.lifecycleState === 'reinstated') && isActiveSummaryState(a.lifecycleState)).length,
      challengedAssumptions: byLifecycle.challenged ?? 0,
      candidateAssumptions: byLifecycle.candidate ?? 0,
      evidenceAwaitingReview: evidence.filter(e => e.reviewState === 'unreviewed').length,
      staleOrInaccessibleEvidence: evidence.filter(e => e.freshnessState === 'stale' || e.freshnessState === 'access_lost' || e.freshnessState === 'source_deleted').length,
      openInvestigations: open.length,
      exposedNodes: { confirmed: confirmed.size, possible: possible.size },
      pendingInterventions: interventions.filter(i => i.status === 'awaiting_approval' || i.status === 'approved').length
    },
    sources: {
      total: sources.length,
      healthy: sources.filter(s => s.health === 'ok').length,
      failedOrStale: sources.filter(s => s.health === 'degraded' || s.health === 'access_lost').length,
      items: sources.map(s => ({ id: s.id, provider: s.provider, containerKey: s.containerKey, displayName: s.displayName, health: s.health, lastSuccessfulSyncAt: s.lastSuccessfulSyncAt, lastErrorCode: s.lastErrorCode, itemCount: s.itemCount }))
    },
    recentChanges: changes.entries.map(e => e.value),
    truncated: assumptions.length > 1000 || evidence.length > 5000 || investigations.length > 500 || interventions.length > 500
  };
}

export async function listAudit(ctx: Ctx, payload: unknown): Promise<{ items: AuditEvent[]; nextCursor: string | null }> {
  const input = parse(schemas.auditList, payload);
  await authorize(ctx, input.workspaceId, 'read');
  const page = await filteredPage<AuditEvent>(ctx.repo, K.auditPrefix(input.workspaceId), { cursor: input.cursor ?? null, limit: input.limit }, e => (input.entityType ? e.entityType === input.entityType : true));
  return { items: page.items, nextCursor: page.nextCursor };
}


