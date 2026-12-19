import type { Assumption, Evidence, Workspace } from '../../src/domain/types.js';
import { createAssumption } from '../../src/services/assumptionService.js';
import { createEvidence, reviewEvidence } from '../../src/services/evidenceService.js';
import { createNode, proposeRelationship, reviewRelationship } from '../../src/services/graphService.js';
import { connectSource } from '../../src/services/sourceService.js';
import { createWorkspace, setMember } from '../../src/services/workspaceService.js';
import type { World } from './harness.js';

export async function workspaceWithRoles(world: World, roles: Record<string, 'viewer' | 'contributor' | 'reviewer' | 'approver'> = {}): Promise<Workspace> {
  let ws = await createWorkspace(world.as('user-admin'), { name: 'ERP Programme' });
  for (const [accountId, role] of Object.entries(roles)) {
    ws = await setMember(world.as('user-admin'), { workspaceId: ws.id, expectedVersion: ws.version, accountId, role });
  }
  return ws;
}

export async function activeAssumption(world: World, ws: Workspace, statement = 'The integration supplier will deliver the migration API by 10 December.'): Promise<Assumption> {
  return createAssumption(world.as('user-admin'), { workspaceId: ws.id, title: 'Migration API delivery date', statement, department: 'PMO', accept: true });
}

export async function verifiedEvidence(world: World, ws: Workspace, assumptionId: string, polarity: 'supports' | 'contradicts', suffix = ''): Promise<Evidence> {
  const created = await createEvidence(world.as('user-admin'), { workspaceId: ws.id, assumptionId, title: `Evidence ${polarity}${suffix}`, excerpt: `Supplier statement that ${polarity} the date${suffix}`, polarity });
  const reviewed = await reviewEvidence(world.as('user-admin'), { workspaceId: ws.id, evidenceId: created.id, expectedVersion: created.version, reviewState: 'verified', rationale: 'Checked against source' });
  return reviewed.evidence;
}

export async function connectJira(world: World, ws: Workspace): Promise<string> {
  const source = await connectSource(world.as('user-admin'), { workspaceId: ws.id, provider: 'jira', containerKey: 'PMO' });
  return source.id;
}

/** Builds assumption -> milestone -> (milestone verified, commitment inferred) with reviewed edges. */
export async function buildGraph(world: World, ws: Workspace, assumptionId: string, evidenceId: string): Promise<{ api: string; fin: string; launch: string }> {
  const ctx = (): ReturnType<World['as']> => world.as('user-admin');
  const api = (await createNode(ctx(), { workspaceId: ws.id, nodeType: 'milestone', title: 'Migration API available' })).id;
  const fin = (await createNode(ctx(), { workspaceId: ws.id, nodeType: 'milestone', title: 'Finance data migration' })).id;
  const launch = (await createNode(ctx(), { workspaceId: ws.id, nodeType: 'commitment', title: 'ERP launch readiness' })).id;
  const link = async (fromType: string, from: string, toType: string, to: string, type: string, decision: 'verified' | 'inferred'): Promise<void> => {
    const rel = await proposeRelationship(ctx(), { workspaceId: ws.id, fromNodeType: fromType, fromNodeId: from, toNodeType: toType, toNodeId: to, relationshipType: type, rationale: 'Recorded in programme plan', provenanceEvidenceIds: [evidenceId] });
    await reviewRelationship(ctx(), { workspaceId: ws.id, relationshipId: rel.id, expectedVersion: rel.version, decision, rationale: 'Reviewed against plan' });
  };
  await link('assumption', assumptionId, 'milestone', api, 'constrains', 'verified');
  await link('milestone', api, 'milestone', fin, 'depends_on', 'verified');
  await link('milestone', fin, 'commitment', launch, 'contributes_to', 'inferred');
  return { api, fin, launch };
}
