import { AppError } from '../domain/errors';
import { RELATIONSHIP_POLICIES, computeGraphVersion, traverse, validateEdgeTypes, type GraphEdge, type TraversalResult } from '../domain/graph';
import { SCHEMA_VERSION, type Assumption, type Evidence, type GraphNodeRecord, type NodeType, type Page, type Relationship, type WorkItem } from '../domain/types';
import { listAll, updateVersioned } from '../ports/repository';
import { assertOwned, authorize } from './access';
import { audit } from './audit';
import { iso, type Ctx } from './context';
import { K } from './keys';
import { filteredPage } from './paging';
import { parse, schemas } from './validation';

export const MAX_RELATIONSHIPS_PER_WORKSPACE = 2000;

export interface NodeSummary {
  id: string;
  type: NodeType;
  title: string;
  state: string | null;
  canonicalUrl: string | null;
  synthetic: boolean;
}

export async function resolveNode(ctx: Ctx, workspaceId: string, type: NodeType, id: string): Promise<NodeSummary | null> {
  switch (type) {
    case 'assumption': {
      const a = await ctx.repo.get<Assumption>(K.assumption(workspaceId, id));
      return a ? { id, type, title: a.title, state: a.lifecycleState, canonicalUrl: null, synthetic: a.origin === 'synthetic' } : null;
    }
    case 'evidence': {
      const e = await ctx.repo.get<Evidence>(K.evidence(workspaceId, id));
      return e ? { id, type, title: e.title, state: e.reviewState, canonicalUrl: e.sourceRef.canonicalUrl || null, synthetic: e.sourceRef.provider === 'synthetic' } : null;
    }
    case 'jira_issue':
    case 'confluence_page': {
      const provider = type === 'jira_issue' ? 'jira' : 'confluence';
      const w = (await ctx.repo.get<WorkItem>(K.workItem(workspaceId, provider, id))) ?? (await ctx.repo.get<WorkItem>(K.workItem(workspaceId, 'synthetic', id)));
      return w ? { id, type, title: w.issueKey ? `${w.issueKey} ${w.title}` : w.title, state: w.status, canonicalUrl: w.canonicalUrl || null, synthetic: w.provider === 'synthetic' } : null;
    }
    default: {
      const n = await ctx.repo.get<GraphNodeRecord>(K.node(workspaceId, id));
      return n && n.nodeType === type ? { id, type, title: n.title, state: n.status, canonicalUrl: null, synthetic: false } : null;
    }
  }
}

export async function createNode(ctx: Ctx, payload: unknown): Promise<GraphNodeRecord> {
  const input = parse(schemas.nodeCreate, payload);
  await authorize(ctx, input.workspaceId, 'contribute');
  const now = iso(ctx);
  const node: GraphNodeRecord = {
    id: ctx.newId(input.nodeType.slice(0, 3)),
    workspaceId: input.workspaceId,
    nodeType: input.nodeType,
    title: input.title,
    description: input.description,
    ownerRef: input.ownerRef ?? null,
    dueDate: input.dueDate ?? null,
    status: 'open',
    sourceRefs: [],
    createdBy: ctx.accountId,
    createdAt: now,
    updatedAt: now,
    version: 1,
    schemaVersion: SCHEMA_VERSION
  };
  await ctx.repo.put(K.node(input.workspaceId, node.id), node);
  await audit(ctx, { workspaceId: input.workspaceId, action: `${input.nodeType}.created`, entityType: input.nodeType, entityId: node.id, afterVersion: 1 });
  return node;
}

export async function listNodes(ctx: Ctx, payload: unknown): Promise<Page<NodeSummary>> {
  const input = parse(schemas.nodeList, payload);
  await authorize(ctx, input.workspaceId, 'read');
  const wantsWork = input.nodeType === 'jira_issue' || input.nodeType === 'confluence_page';
  if (wantsWork) {
    const page = await filteredPage<WorkItem>(ctx.repo, K.workItemPrefix(input.workspaceId), { cursor: input.cursor ?? null, limit: input.limit }, w => w.nodeType === input.nodeType);
    return { items: page.items.map(w => ({ id: w.providerObjectId, type: w.nodeType, title: w.issueKey ? `${w.issueKey} ${w.title}` : w.title, state: w.status, canonicalUrl: w.canonicalUrl || null, synthetic: w.provider === 'synthetic' })), nextCursor: page.nextCursor };
  }
  const page = await filteredPage<GraphNodeRecord>(ctx.repo, K.nodePrefix(input.workspaceId), { cursor: input.cursor ?? null, limit: input.limit }, n => (input.nodeType ? n.nodeType === input.nodeType : true));
  return { items: page.items.map(n => ({ id: n.id, type: n.nodeType, title: n.title, state: n.status, canonicalUrl: null, synthetic: false })), nextCursor: page.nextCursor };
}

export async function lookupNodes(ctx: Ctx, payload: unknown): Promise<{ nodes: Record<string, NodeSummary | null> }> {
  const input = parse(schemas.nodeLookup, payload);
  await authorize(ctx, input.workspaceId, 'read');
  const nodes: Record<string, NodeSummary | null> = {};
  for (const id of input.ids) {
    // Type is not supplied by callers here; try each type bucket so IDs resolve without trusting the client.
    let found: NodeSummary | null = null;
    for (const type of ['assumption', 'decision', 'commitment', 'milestone', 'workstream_team', 'jira_issue', 'confluence_page', 'evidence'] as NodeType[]) {
      found = await resolveNode(ctx, input.workspaceId, type, id);
      if (found) break;
    }
    nodes[id] = found;
  }
  return { nodes };
}

export async function proposeRelationship(ctx: Ctx, payload: unknown, options: { suggestedVia?: 'teamwork_graph' } = {}): Promise<Relationship> {
  const input = parse(schemas.relationshipPropose, payload);
  await authorize(ctx, input.workspaceId, 'contribute');
  const check = validateEdgeTypes(input.relationshipType, input.fromNodeType, input.toNodeType);
  if (!check.ok) throw new AppError('VALIDATION_ERROR', check.reason);
  if (input.fromNodeId === input.toNodeId && input.fromNodeType === input.toNodeType) throw new AppError('VALIDATION_ERROR', 'A relationship cannot connect a node to itself.');
  const [from, to] = await Promise.all([
    resolveNode(ctx, input.workspaceId, input.fromNodeType, input.fromNodeId),
    resolveNode(ctx, input.workspaceId, input.toNodeType, input.toNodeId)
  ]);
  if (!from) throw new AppError('NOT_FOUND', 'The starting node does not exist in this workspace.');
  if (!to) throw new AppError('NOT_FOUND', 'The ending node does not exist in this workspace.');
  for (const evidenceId of input.provenanceEvidenceIds) {
    assertOwned(await ctx.repo.get<Evidence>(K.evidence(input.workspaceId, evidenceId)), input.workspaceId, 'Provenance evidence');
  }
  const existing = await listAll<Relationship>(ctx.repo, K.relationshipPrefix(input.workspaceId), MAX_RELATIONSHIPS_PER_WORKSPACE);
  if (existing.length >= MAX_RELATIONSHIPS_PER_WORKSPACE) throw new AppError('GRAPH_LIMIT_REACHED', 'This workspace reached its relationship limit.');
  const duplicate = existing.find(r => r.status === 'active' && r.reviewState !== 'rejected' && r.fromNodeId === input.fromNodeId && r.toNodeId === input.toNodeId && r.relationshipType === input.relationshipType);
  if (duplicate) throw new AppError('DUPLICATE_REQUEST', 'This relationship is already recorded.');
  const now = iso(ctx);
  const record: Relationship = {
    id: ctx.newId('rel'),
    workspaceId: input.workspaceId,
    fromNodeType: input.fromNodeType,
    fromNodeId: input.fromNodeId,
    toNodeType: input.toNodeType,
    toNodeId: input.toNodeId,
    relationshipType: input.relationshipType,
    verificationClass: 'inferred',
    reviewState: 'proposed',
    status: 'active',
    rationale: input.rationale,
    provenanceEvidenceIds: input.provenanceEvidenceIds,
    sourceRefs: [],
    createdBy: ctx.accountId,
    reviewedBy: null,
    reviewedAt: null,
    reviewRationale: null,
    suggestedVia: options.suggestedVia ?? null,
    synthetic: false,
    createdAt: now,
    updatedAt: now,
    version: 1,
    schemaVersion: SCHEMA_VERSION
  };
  await ctx.repo.put(K.relationship(input.workspaceId, record.id), record);
  await audit(ctx, { workspaceId: input.workspaceId, action: 'relationship.proposed', entityType: 'relationship', entityId: record.id, afterVersion: 1, rationale: input.rationale, safeMetadata: { type: input.relationshipType, via: options.suggestedVia ?? 'manual' } });
  return record;
}

export async function reviewRelationship(ctx: Ctx, payload: unknown): Promise<Relationship> {
  const input = parse(schemas.relationshipReview, payload);
  await authorize(ctx, input.workspaceId, 'review');
  assertOwned(await ctx.repo.get<Relationship>(K.relationship(input.workspaceId, input.relationshipId)), input.workspaceId, 'Relationship');
  const updated = await updateVersioned<Relationship>(ctx.repo, K.relationship(input.workspaceId, input.relationshipId), input.expectedVersion, current => {
    if (current.status !== 'active') throw new AppError('CONFLICT_VERSION', 'A retracted relationship cannot be reviewed.');
    if (current.reviewState === 'rejected') throw new AppError('CONFLICT_VERSION', 'A rejected relationship cannot be reviewed again.');
    return {
      ...current,
      reviewState: input.decision === 'rejected' ? 'rejected' : 'reviewed',
      verificationClass: input.decision === 'verified' ? 'verified' : 'inferred',
      reviewedBy: ctx.accountId,
      reviewedAt: iso(ctx),
      reviewRationale: input.rationale,
      updatedAt: iso(ctx),
      version: current.version + 1
    };
  });
  await audit(ctx, { workspaceId: input.workspaceId, action: `relationship.${input.decision}`, entityType: 'relationship', entityId: updated.id, beforeVersion: input.expectedVersion, afterVersion: updated.version, rationale: input.rationale });
  return updated;
}

export async function retractRelationship(ctx: Ctx, payload: unknown): Promise<Relationship> {
  const input = parse(schemas.relationshipRetract, payload);
  await authorize(ctx, input.workspaceId, 'review');
  assertOwned(await ctx.repo.get<Relationship>(K.relationship(input.workspaceId, input.relationshipId)), input.workspaceId, 'Relationship');
  const updated = await updateVersioned<Relationship>(ctx.repo, K.relationship(input.workspaceId, input.relationshipId), input.expectedVersion, current => ({
    ...current,
    status: 'retracted',
    reviewRationale: input.rationale,
    updatedAt: iso(ctx),
    version: current.version + 1
  }));
  await audit(ctx, { workspaceId: input.workspaceId, action: 'relationship.retracted', entityType: 'relationship', entityId: updated.id, beforeVersion: input.expectedVersion, afterVersion: updated.version, rationale: input.rationale });
  return updated;
}

export async function listRelationships(ctx: Ctx, payload: unknown): Promise<Page<Relationship>> {
  const input = parse(schemas.relationshipList, payload);
  await authorize(ctx, input.workspaceId, 'read');
  const page = await filteredPage<Relationship>(ctx.repo, K.relationshipPrefix(input.workspaceId), { cursor: input.cursor ?? null, limit: input.limit }, r =>
    r.workspaceId === input.workspaceId && (input.status ? r.status === input.status : true) && (input.reviewState ? r.reviewState === input.reviewState : true)
  );
  return { items: page.items, nextCursor: page.nextCursor };
}

export interface GraphView extends TraversalResult {
  nodes: Record<string, NodeSummary | null>;
  edges: Relationship[];
}

/** Core traversal used by the explorer and by investigations. Reads only persisted records. */
export async function runTraversal(
  ctx: Ctx,
  workspaceId: string,
  sourceType: NodeType,
  sourceId: string,
  options: { maxDepth?: number; maxNodes?: number; includeInferred?: boolean }
): Promise<GraphView> {
  const source = await resolveNode(ctx, workspaceId, sourceType, sourceId);
  if (!source) throw new AppError('NOT_FOUND', 'The source node does not exist in this workspace.');
  const relationships = await listAll<Relationship>(ctx.repo, K.relationshipPrefix(workspaceId), MAX_RELATIONSHIPS_PER_WORKSPACE);
  const edges: GraphEdge[] = relationships
    .filter(r => r.workspaceId === workspaceId)
    .map(r => ({
      id: r.id,
      from: r.fromNodeId,
      fromType: r.fromNodeType,
      to: r.toNodeId,
      toType: r.toNodeType,
      relationshipType: r.relationshipType,
      verificationClass: r.verificationClass,
      status: r.status,
      reviewState: r.reviewState,
      provenanceEvidenceIds: r.provenanceEvidenceIds,
      reviewedBy: r.reviewedBy
    }));
  const endpoints = new Map<string, NodeType>();
  for (const e of edges) {
    endpoints.set(e.from, e.fromType);
    endpoints.set(e.to, e.toType);
  }
  endpoints.set(sourceId, sourceType);
  const existing = new Set<string>();
  const nodes: Record<string, NodeSummary | null> = {};
  const entries = [...endpoints.entries()];
  for (let i = 0; i < entries.length; i += 10) {
    await Promise.all(
      entries.slice(i, i + 10).map(async ([id, type]) => {
        const node = await resolveNode(ctx, workspaceId, type, id);
        nodes[id] = node;
        if (node) existing.add(id);
      })
    );
  }
  const graphVersion = computeGraphVersion(relationships);
  const result = traverse({ sourceId, sourceType, edges, nodeIds: existing, graphVersion, ...options });
  return { ...result, nodes, edges: relationships.filter(r => result.paths.some(p => p.pathRelationshipIds.includes(r.id))) };
}

export async function explore(ctx: Ctx, payload: unknown): Promise<GraphView> {
  const input = parse(schemas.graphExplore, payload);
  await authorize(ctx, input.workspaceId, 'read');
  return runTraversal(ctx, input.workspaceId, input.sourceType, input.sourceId, { maxDepth: input.maxDepth, maxNodes: input.maxNodes, includeInferred: input.includeInferred });
}

export { RELATIONSHIP_POLICIES };



