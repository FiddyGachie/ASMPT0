import { beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../../src/domain/errors';
import { confluencePageAri, jiraIssueAri, parseAri } from '../../src/domain/twg';
import type { Relationship } from '../../src/domain/types';
import { CONFLUENCE_LINKED_QUERY, JIRA_HIERARCHY_QUERY, TeamworkGraphAdapter, parseConnection } from '../../src/infra/teamworkGraphAdapter';
import { explore, listRelationships, reviewRelationship } from '../../src/services/graphService';
import { K } from '../../src/services/keys';
import { connectSource, syncSource } from '../../src/services/sourceService';
import { proposeFromSuggestions, suggest } from '../../src/services/teamworkGraphService';
import { activeAssumption, workspaceWithRoles } from '../helpers/scenario';
import { SITE_ID, makeWorld, type World } from '../helpers/harness';

let world: World;
beforeEach(() => {
  world = makeWorld();
  world.features.teamworkGraph = true;
});

const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return 'NO_ERROR';
  } catch (e) {
    return e instanceof AppError ? e.code : `UNEXPECTED:${String(e)}`;
  }
};
const ari = (type: string, id: string, app = 'jira'): string => `ari:cloud:${app}:${SITE_ID}:${type}/${id}`;

/** Workspace with Jira issues PMO-1 (id 101) .. PMO-4 and a Confluence space, all synced. */
async function synced(roles: Record<string, 'viewer' | 'contributor' | 'reviewer' | 'approver'> = {}) {
  const ws = await workspaceWithRoles(world, roles);
  const jira = await connectSource(world.as('user-admin'), { workspaceId: ws.id, provider: 'jira', containerKey: 'PMO' });
  const conf = await connectSource(world.as('user-admin'), { workspaceId: ws.id, provider: 'confluence', containerKey: 'ERP' });
  for (const [n, id] of [[1, '101'], [2, '102'], [3, '103'], [4, '104']] as const) world.jira.addIssue(`PMO-${n}`, `Issue ${n}`, 'body', `2026-01-0${n}T10:00:00.000+0000`).id = id;
  world.confluence.addPage('201', 'Plan', 'text', 1, '2026-01-01T00:00:00Z');
  world.confluence.addPage('202', 'Risks', 'text', 1, '2026-01-02T00:00:00Z');
  await syncSource(world.as('user-admin'), { workspaceId: ws.id, sourceId: jira.id, idempotencyKey: 'j' });
  await syncSource(world.as('user-admin'), { workspaceId: ws.id, sourceId: conf.id, idempotencyKey: 'c' });
  return ws;
}

describe('ARIs', () => {
  it('builds and parses only well-formed ARIs', () => {
    expect(jiraIssueAri(SITE_ID, '101')).toBe(`ari:cloud:jira:${SITE_ID}:issue/101`);
    expect(confluencePageAri(SITE_ID, '201')).toBe(`ari:cloud:confluence:${SITE_ID}:page/201`);
    expect(jiraIssueAri(SITE_ID, '10x')).toBeNull();
    expect(jiraIssueAri('not a site', '101')).toBeNull();
    expect(parseAri(ari('issue', '101'))).toEqual({ app: 'jira', siteId: SITE_ID, objectType: 'issue', objectId: '101' });
    for (const bad of ['', 'ari:cloud:jira', 'http://evil', 'ari:cloud:jira:site:issue/../x', `ari:cloud:jira:${SITE_ID}:issue/`]) expect(parseAri(bad), bad).toBeNull();
  });
});

describe('Teamwork Graph adapter', () => {
  const ok = (body: unknown) => async () => ({ status: 200, json: async () => body });
  it('sends the curated query with typed variables and parses a Relay connection', async () => {
    const seen: { query: string; variables: Record<string, unknown> }[] = [];
    const adapter = new TeamworkGraphAdapter(async (query, variables) => {
      seen.push({ query, variables });
      return { status: 200, json: async () => ({ data: { jiraWorkItemHierarchy: { edges: [{ node: { __typename: 'JiraWorkItem', id: ari('issue', '102'), title: 'Issue 2' } }, { node: { id: '' } }], pageInfo: { hasNextPage: true } } } }) };
    });
    const result = await adapter.jiraRelated(ari('issue', '101'), 'BLOCKED_BY');
    expect(result).toEqual({ items: [{ ari: ari('issue', '102'), title: 'Issue 2' }], hasMore: true });
    expect(seen[0]?.variables).toEqual({ id: ari('issue', '101'), kinds: ['BLOCKED_BY'] });
    expect(seen[0]?.query).toContain('jiraWorkItemHierarchy');
    expect(JIRA_HIERARCHY_QUERY).toContain('first: 25');
    expect(CONFLUENCE_LINKED_QUERY).toContain('confluencePageLinkedConfluencePages');
  });

  it('maps HTTP and GraphQL failures to typed errors without echoing provider text', async () => {
    await expect(new TeamworkGraphAdapter(async () => ({ status: 403, json: async () => ({}) })).jiraRelated('a', 'CHILD')).rejects.toMatchObject({ code: 'SOURCE_ACCESS_LOST' });
    await expect(new TeamworkGraphAdapter(async () => ({ status: 429, json: async () => ({}) })).jiraRelated('a', 'CHILD')).rejects.toMatchObject({ code: 'RATE_LIMITED', transient: true });
    await expect(new TeamworkGraphAdapter(async () => ({ status: 503, json: async () => ({}) })).jiraRelated('a', 'CHILD')).rejects.toMatchObject({ code: 'SOURCE_UNAVAILABLE', transient: true });
    await expect(new TeamworkGraphAdapter(async () => { throw new Error('socket'); }).jiraRelated('a', 'CHILD')).rejects.toMatchObject({ code: 'SOURCE_UNAVAILABLE' });
    const err = await new TeamworkGraphAdapter(ok({ errors: [{ message: 'SECRET internal detail' }] })).confluenceLinkedPages('a').catch((e: AppError) => e);
    expect(err).toMatchObject({ code: 'SOURCE_UNAVAILABLE' });
    expect((err as AppError).message).not.toContain('SECRET');
  });

  it('treats an empty or partial response as no results (scope not granted looks like this)', () => {
    expect(parseConnection({ data: { jiraWorkItemHierarchy: { edges: [] } } }, 'jiraWorkItemHierarchy')).toEqual({ items: [], hasMore: false });
    expect(parseConnection({ data: null }, 'x')).toEqual({ items: [], hasMore: false });
    expect(parseConnection('garbage', 'x')).toEqual({ items: [], hasMore: false });
  });
});

describe('suggestions (read-only)', () => {
  it('is disabled unless the flag is on, and needs contributor access', async () => {
    const ws = await synced({ 'user-view': 'viewer' });
    world.features.teamworkGraph = false;
    expect(await code(suggest(world.as('user-admin'), { workspaceId: ws.id, nodeType: 'jira_issue', nodeId: 'PMO-1' }))).toBe('APP_CONFIGURATION_REQUIRED');
    world.features.teamworkGraph = true;
    expect(await code(suggest(world.as('user-view'), { workspaceId: ws.id, nodeType: 'jira_issue', nodeId: 'PMO-1' }))).toBe('FORBIDDEN');
    expect(await code(suggest(world.as('stranger'), { workspaceId: ws.id, nodeType: 'jira_issue', nodeId: 'PMO-1' }))).toBe('NOT_FOUND');
    expect(world.twg.calls).toHaveLength(0);
  });

  it('maps each hierarchy kind to the right relationship, direction and impact class', async () => {
    const ws = await synced();
    world.twg.hierarchy = {
      BLOCKS: { items: [{ ari: ari('issue', '102'), title: 'Blocked by PMO-1' }], hasMore: false },
      BLOCKED_BY: { items: [{ ari: ari('issue', '103'), title: 'Blocker' }], hasMore: false },
      CHILD: { items: [{ ari: ari('issue', '104'), title: 'Child task' }], hasMore: false }
    };
    const r = await suggest(world.as('user-admin'), { workspaceId: ws.id, nodeType: 'jira_issue', nodeId: 'PMO-1' });
    const by = Object.fromEntries(r.suggestions.map(s => [s.via, s]));
    expect(by['jiraWorkItemHierarchy:BLOCKS']).toMatchObject({ relationshipType: 'blocks', fromNodeId: 'PMO-1', toNodeId: 'PMO-2', impactEligible: true });
    expect(by['jiraWorkItemHierarchy:BLOCKED_BY']).toMatchObject({ relationshipType: 'blocks', fromNodeId: 'PMO-3', toNodeId: 'PMO-1' });
    expect(by['jiraWorkItemHierarchy:CHILD']).toMatchObject({ relationshipType: 'contributes_to', fromNodeId: 'PMO-4', toNodeId: 'PMO-1' });
    expect(world.twg.calls.map(c => c.kind).sort()).toEqual(['BLOCKED_BY', 'BLOCKS', 'CHILD', 'PARENT']);
    expect(world.twg.calls[0]?.ari).toBe(ari('issue', '101'));
    expect(r.notes.join(' ')).toMatch(/Only objects from sources already synced/);
  });

  it('reports related objects that are not in synced sources, or from another site, as unmatched, never as nodes', async () => {
    const ws = await synced();
    world.twg.hierarchy = {
      CHILD: {
        items: [
          { ari: ari('issue', '999'), title: 'Unsynced issue' },
          { ari: `ari:cloud:jira:ffffffff-0000-0000-0000-000000000000:issue/101`, title: 'Other site' },
          { ari: 'not-an-ari', title: 'Garbage' }
        ],
        hasMore: true
      }
    };
    const r = await suggest(world.as('user-admin'), { workspaceId: ws.id, nodeType: 'jira_issue', nodeId: 'PMO-1' });
    expect(r.suggestions).toEqual([]);
    expect(r.unmatched).toHaveLength(3);
    expect(r.unmatched.every(u => u.reason === 'not_in_synced_sources')).toBe(true);
    expect(r.truncated).toBe(true);
    expect(r.notes.join(' ')).toMatch(/incomplete/);
  });

  it('suggests Confluence links as context-only, and marks already recorded relationships', async () => {
    const ws = await synced();
    world.twg.linkedPages = { items: [{ ari: ari('page', '202', 'confluence'), title: 'Risks' }], hasMore: false };
    const r = await suggest(world.as('user-admin'), { workspaceId: ws.id, nodeType: 'confluence_page', nodeId: '201' });
    expect(r.suggestions).toHaveLength(1);
    expect(r.suggestions[0]).toMatchObject({ relationshipType: 'references', fromNodeId: '201', toNodeId: '202', impactEligible: false, alreadyRecorded: false });
    await proposeFromSuggestions(world.as('user-admin'), { workspaceId: ws.id, nodeType: 'confluence_page', nodeId: '201', selections: [r.suggestions[0]!.key] });
    const again = await suggest(world.as('user-admin'), { workspaceId: ws.id, nodeType: 'confluence_page', nodeId: '201' });
    expect(again.suggestions[0]?.alreadyRecorded).toBe(true);
  });

  it('is honest when Teamwork Graph is unavailable, and when the item is not synced or predates ARI support', async () => {
    const ws = await synced();
    world.twg.error = new AppError('SOURCE_UNAVAILABLE', 'down', true);
    expect(await code(suggest(world.as('user-admin'), { workspaceId: ws.id, nodeType: 'jira_issue', nodeId: 'PMO-1' }))).toBe('SOURCE_UNAVAILABLE');
    world.twg.error = null;
    expect(await code(suggest(world.as('user-admin'), { workspaceId: ws.id, nodeType: 'jira_issue', nodeId: 'PMO-99' }))).toBe('NOT_FOUND');
    const item = (await world.repo.get<Record<string, unknown>>(K.workItem(ws.id, 'jira', 'PMO-1')))!;
    await world.repo.put(K.workItem(ws.id, 'jira', 'PMO-1'), { ...item, externalId: null });
    expect(await code(suggest(world.as('user-admin'), { workspaceId: ws.id, nodeType: 'jira_issue', nodeId: 'PMO-1' }))).toBe('APP_CONFIGURATION_REQUIRED');
  });

  it('returns an explicit note when nothing comes back (possibly scopes not granted)', async () => {
    const ws = await synced();
    const r = await suggest(world.as('user-admin'), { workspaceId: ws.id, nodeType: 'jira_issue', nodeId: 'PMO-1' });
    expect(r.suggestions).toEqual([]);
    expect(r.notes.join(' ')).toMatch(/scopes were not granted/);
  });
});

describe('proposals from suggestions never become verified automatically', () => {
  it('creates only PROPOSED relationships tagged teamwork_graph; they do not affect paths until a reviewer decides', async () => {
    const ws = await synced({ 'user-rev': 'reviewer' });
    const a = await activeAssumption(world, ws);
    world.twg.hierarchy = { BLOCKED_BY: { items: [{ ari: ari('issue', '103'), title: 'Blocker' }], hasMore: false } };
    const s = await suggest(world.as('user-admin'), { workspaceId: ws.id, nodeType: 'jira_issue', nodeId: 'PMO-1' });
    const out = await proposeFromSuggestions(world.as('user-admin'), { workspaceId: ws.id, nodeType: 'jira_issue', nodeId: 'PMO-1', selections: [s.suggestions[0]!.key] });
    expect(out.proposed).toHaveLength(1);
    const rel = out.proposed[0] as Relationship;
    expect(rel).toMatchObject({ reviewState: 'proposed', verificationClass: 'inferred', suggestedVia: 'teamwork_graph', status: 'active', reviewedBy: null, relationshipType: 'blocks', fromNodeId: 'PMO-3', toNodeId: 'PMO-1' });
    expect(rel.rationale).toMatch(/Suggested by Teamwork Graph/);
    expect(rel.rationale).toMatch(/Unverified until a reviewer decides/);

    // not part of any traversal while proposed
    const graph = await explore(world.as('user-admin'), { workspaceId: ws.id, sourceType: 'assumption', sourceId: a.id });
    expect(graph.paths).toHaveLength(0);

    // the audit trail says where it came from
    const audit = (await world.repo.list<{ action: string; safeMetadata: Record<string, unknown> }>(K.auditPrefix(ws.id), { limit: 100 })).entries.map(e => e.value);
    expect(audit.some(e => e.action === 'relationship.proposed' && e.safeMetadata.via === 'teamwork_graph')).toBe(true);
    expect(audit.some(e => e.action === 'teamwork_graph.proposed')).toBe(true);

    // a reviewer can verify or reject it through the normal flow
    const reviewed = await reviewRelationship(world.as('user-rev'), { workspaceId: ws.id, relationshipId: rel.id, expectedVersion: rel.version, decision: 'inferred', rationale: 'Plausible per Teamwork Graph link' });
    expect(reviewed).toMatchObject({ reviewState: 'reviewed', verificationClass: 'inferred', suggestedVia: 'teamwork_graph', reviewedBy: 'user-rev' });
    const listed = await listRelationships(world.as('user-admin'), { workspaceId: ws.id, reviewState: 'reviewed' });
    expect(listed.items).toHaveLength(1);
  });

  it('ignores forged selections that Teamwork Graph did not return, and duplicates', async () => {
    const ws = await synced();
    world.twg.hierarchy = { CHILD: { items: [{ ari: ari('issue', '104'), title: 'Child' }], hasMore: false } };
    const s = await suggest(world.as('user-admin'), { workspaceId: ws.id, nodeType: 'jira_issue', nodeId: 'PMO-1' });
    const real = s.suggestions[0]!.key;
    const out = await proposeFromSuggestions(world.as('user-admin'), { workspaceId: ws.id, nodeType: 'jira_issue', nodeId: 'PMO-1', selections: [real, real, 'blocks|PMO-1|PMO-2', 'constrains|x|y'] });
    expect(out.proposed).toHaveLength(1);
    expect(out.skipped.map(x => x.reason)).toEqual(['not_suggested_by_teamwork_graph', 'not_suggested_by_teamwork_graph']);
    const again = await proposeFromSuggestions(world.as('user-admin'), { workspaceId: ws.id, nodeType: 'jira_issue', nodeId: 'PMO-1', selections: [real] });
    expect(again.proposed).toHaveLength(0);
    expect(again.skipped[0]?.reason).toBe('already_recorded');
    expect((await world.repo.list(K.relationshipPrefix(ws.id))).entries).toHaveLength(1);
  });

  it('enforces role, flag, workspace boundary and input limits', async () => {
    const ws = await synced({ 'user-view': 'viewer', 'user-con': 'contributor' });
    world.twg.hierarchy = { CHILD: { items: [{ ari: ari('issue', '104'), title: 'Child' }], hasMore: false } };
    const s = await suggest(world.as('user-con'), { workspaceId: ws.id, nodeType: 'jira_issue', nodeId: 'PMO-1' });
    const body = { workspaceId: ws.id, nodeType: 'jira_issue' as const, nodeId: 'PMO-1', selections: [s.suggestions[0]!.key] };
    expect(await code(proposeFromSuggestions(world.as('user-view'), body))).toBe('FORBIDDEN');
    expect(await code(proposeFromSuggestions(world.as('stranger'), body))).toBe('NOT_FOUND');
    expect(await code(proposeFromSuggestions(world.as('user-con'), { ...body, selections: [] }))).toBe('VALIDATION_ERROR');
    expect(await code(proposeFromSuggestions(world.as('user-con'), { ...body, selections: Array.from({ length: 26 }, (_, i) => `blocks|a|b${i}`) }))).toBe('VALIDATION_ERROR');
    expect(await code(proposeFromSuggestions(world.as('user-con'), { ...body, extra: 'x' }))).toBe('VALIDATION_ERROR');
    world.features.teamworkGraph = false;
    expect(await code(proposeFromSuggestions(world.as('user-con'), body))).toBe('APP_CONFIGURATION_REQUIRED');
    expect((await world.repo.list(K.relationshipPrefix(ws.id))).entries).toHaveLength(0);
  });

  it('a proposal for a related object is still limited to this workspace: another workspace cannot use these IDs', async () => {
    const ws = await synced();
    const other = await workspaceWithRoles(world);
    void other;
    const { createWorkspace } = await import('../../src/services/workspaceService');
    const mallory = await createWorkspace(world.as('mallory'), { name: 'Mallory workspace' });
    expect(await code(suggest(world.as('mallory'), { workspaceId: mallory.id, nodeType: 'jira_issue', nodeId: 'PMO-1' }))).toBe('NOT_FOUND');
    expect(await code(suggest(world.as('mallory'), { workspaceId: ws.id, nodeType: 'jira_issue', nodeId: 'PMO-1' }))).toBe('NOT_FOUND');
  });
});
