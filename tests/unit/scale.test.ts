import { describe, expect, it } from 'vitest';
import { traverse, type GraphEdge } from '../../src/domain/graph.js';
import { AppError } from '../../src/domain/errors.js';
import { listAssumptions } from '../../src/services/assumptionService.js';
import { getSummary } from '../../src/services/dashboardService.js';
import { MAX_RELATIONSHIPS_PER_WORKSPACE } from '../../src/services/graphService.js';
import { K } from '../../src/services/keys.js';
import { sanitizeText } from '../../src/domain/text.js';
import { workspaceWithRoles } from '../helpers/scenario.js';
import { makeWorld } from '../helpers/harness.js';

const mk = (id: string, from: string, to: string): GraphEdge => ({ id, from, fromType: 'milestone', to, toType: 'milestone', relationshipType: 'depends_on', verificationClass: 'verified', status: 'active', reviewState: 'reviewed', provenanceEvidenceIds: ['e'], reviewedBy: 'r' });

describe('bounds with large data', () => {
  it('traversal over a dense 2,000-edge graph stays within hard caps and finishes quickly', () => {
    const edges: GraphEdge[] = [];
    const ids = new Set<string>(['A']);
    // 40 layers x 50 nodes fully connected to the next layer would be 100k edges; cap at the workspace maximum.
    for (let i = 0; edges.length < MAX_RELATIONSHIPS_PER_WORKSPACE; i += 1) {
      const from = i < 50 ? 'A' : `N${i % 200}`;
      const to = `N${(i * 7 + 1) % 200}`;
      ids.add(from);
      ids.add(to);
      if (from !== to) edges.push(mk(`e${i}`, from, to));
    }
    const started = Date.now();
    const result = traverse({ sourceId: 'A', sourceType: 'milestone', edges, nodeIds: ids, graphVersion: 'g', maxDepth: 6, maxNodes: 2000 });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(result.paths.length).toBeLessThanOrEqual(2000);
    expect(result.truncation.nodeCount).toBeLessThanOrEqual(2000);
    for (const p of result.paths) expect(p.depth).toBeLessThanOrEqual(6);
  });

  it('a long chain deeper than the hard cap is truncated and reported', () => {
    const edges: GraphEdge[] = Array.from({ length: 50 }, (_, i) => mk(`c${i}`, i === 0 ? 'A' : `C${i}`, `C${i + 1}`));
    const ids = new Set(['A', ...edges.map(e => e.to)]);
    const r = traverse({ sourceId: 'A', sourceType: 'milestone', edges, nodeIds: ids, graphVersion: 'g', maxDepth: 1000 });
    expect(Math.max(...r.paths.map(p => p.depth))).toBe(6);
    expect(r.truncation).toMatchObject({ truncated: true, reason: 'max_depth', maxDepth: 6 });
  });

  it('listing 300 assumptions is paged and never returns more than the page limit', async () => {
    const world = makeWorld();
    const ws = await workspaceWithRoles(world);
    for (let i = 0; i < 300; i += 1) {
      await world.repo.put(K.assumption(ws.id, `asm_${String(i).padStart(4, '0')}`), {
        id: `asm_${i}`, workspaceId: ws.id, title: `Assumption ${i}`, statement: `Statement ${i}`, department: 'PMO', lifecycleState: i % 3 === 0 ? 'challenged' : 'active', version: 1, schemaVersion: 1, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z'
      });
    }
    let total = 0;
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page: Awaited<ReturnType<typeof listAssumptions>> = await listAssumptions(world.as('user-admin'), { workspaceId: ws.id, limit: 100, cursor });
      expect(page.items.length).toBeLessThanOrEqual(100);
      total += page.items.length;
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor && pages < 10);
    expect(total).toBe(300);
    await expect(listAssumptions(world.as('user-admin'), { workspaceId: ws.id, limit: 101 })).rejects.toBeInstanceOf(AppError);
    const summary = await getSummary(world.as('user-admin'), { workspaceId: ws.id });
    expect(summary.counts.challengedAssumptions).toBe(100);
    expect(summary.counts.activeAssumptions).toBe(200);
  });

  it('very long and hostile text is bounded before storage', () => {
    const long = `${'a'.repeat(100_000)}\u202E${'b'.repeat(100)}`;
    expect(sanitizeText(long, 1200).length).toBe(1200);
    expect(sanitizeText('  \n\t  ', 10)).toBe('');
  });
});
