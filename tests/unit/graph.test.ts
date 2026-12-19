import { describe, expect, it } from 'vitest';
import { RELATIONSHIP_POLICIES, computeGraphVersion, traverse, validateEdgeTypes, type GraphEdge } from '../../src/domain/graph.js';
import type { NodeType } from '../../src/domain/types.js';

let n = 0;
const edge = (from: string, to: string, over: Partial<GraphEdge> = {}, types: [NodeType, NodeType] = ['milestone', 'milestone'], relationshipType = 'depends_on'): GraphEdge => ({
  id: over.id ?? `e${(n += 1)}`, from, fromType: types[0], to, toType: types[1], relationshipType, verificationClass: 'verified', status: 'active', reviewState: 'reviewed', provenanceEvidenceIds: ['ev'], reviewedBy: 'r', ...over
});
const nodes = (...ids: string[]): Set<string> => new Set(ids);
const run = (edges: GraphEdge[], ids: string[], extra: Record<string, unknown> = {}) =>
  traverse({ sourceId: 'A', sourceType: 'milestone', edges, nodeIds: nodes(...ids), graphVersion: 'g1', ...extra });

describe('graph traversal', () => {
  it('follows a simple chain with exact node and edge IDs', () => {
    const r = run([edge('A', 'B', { id: 'e1' }), edge('B', 'C', { id: 'e2' })], ['A', 'B', 'C']);
    expect(r.paths.map(p => p.targetNodeId)).toEqual(['B', 'C']);
    const c = r.paths.find(p => p.targetNodeId === 'C');
    expect(c?.pathNodeIds).toEqual(['A', 'B', 'C']);
    expect(c?.pathRelationshipIds).toEqual(['e1', 'e2']);
    expect(c?.depth).toBe(2);
    expect(c?.impactClass).toBe('confirmed_dependency');
    expect(c?.confidenceClass).toBe('verified_only');
    expect(c?.direct).toBe(false);
    expect(r.paths[0]?.direct).toBe(true);
    expect(r.graphVersion).toBe('g1');
    expect(r.policyVersion).toBeTruthy();
  });

  it('handles branches', () => {
    const r = run([edge('A', 'B'), edge('A', 'C'), edge('C', 'D')], ['A', 'B', 'C', 'D']);
    expect(r.paths.map(p => p.targetNodeId).sort()).toEqual(['B', 'C', 'D']);
  });

  it('is cycle safe', () => {
    const r = run([edge('A', 'B'), edge('B', 'C'), edge('C', 'A'), edge('C', 'B')], ['A', 'B', 'C']);
    expect(r.paths.every(p => new Set(p.pathNodeIds).size === p.pathNodeIds.length)).toBe(true);
    expect(r.paths.map(p => p.targetNodeId)).not.toContain('A');
  });

  it('ignores duplicate edge records', () => {
    const e = edge('A', 'B', { id: 'dup' });
    expect(run([e, { ...e }], ['A', 'B']).paths).toHaveLength(1);
  });

  it('excludes retracted, rejected and unreviewed edges', () => {
    const r = run([edge('A', 'B', { status: 'retracted' }), edge('A', 'C', { reviewState: 'rejected' }), edge('A', 'D', { reviewState: 'proposed' })], ['A', 'B', 'C', 'D']);
    expect(r.paths).toHaveLength(0);
    expect(r.skipped.inactiveOrUnreviewed).toBe(3);
  });

  it('marks any path containing an inferred edge as possible exposure', () => {
    const r = run([edge('A', 'B'), edge('B', 'C', { verificationClass: 'inferred' }), edge('C', 'D')], ['A', 'B', 'C', 'D']);
    const by = Object.fromEntries(r.paths.map(p => [p.targetNodeId, p]));
    expect(by.B?.impactClass).toBe('confirmed_dependency');
    expect(by.C?.impactClass).toBe('possible_exposure');
    expect(by.D?.impactClass).toBe('possible_exposure');
    expect(by.D?.confidenceClass).toBe('includes_inferred');
  });

  it('can exclude inferred edges entirely', () => {
    const r = run([edge('A', 'B', { verificationClass: 'inferred' })], ['A', 'B'], { includeInferred: false });
    expect(r.paths).toHaveLength(0);
  });

  it('rejects invalid endpoint type pairs', () => {
    const bad = edge('A', 'B', {}, ['evidence', 'milestone'], 'depends_on');
    const r = run([bad], ['A', 'B']);
    expect(r.paths).toHaveLength(0);
    expect(r.skipped.invalidTypePair).toBe(1);
    expect(validateEdgeTypes('depends_on', 'evidence', 'milestone').ok).toBe(false);
    expect(validateEdgeTypes('depends_on', 'milestone', 'milestone').ok).toBe(true);
    expect(validateEdgeTypes('nonexistent', 'milestone', 'milestone').ok).toBe(false);
  });

  it('never treats context-only edges as impact edges', () => {
    const ctxEdge = edge('A', 'EV', {}, ['assumption', 'evidence'], 'supported_by');
    const r = traverse({ sourceId: 'A', sourceType: 'assumption', edges: [ctxEdge], nodeIds: nodes('A', 'EV'), graphVersion: 'g' });
    expect(r.paths).toHaveLength(0);
    expect(r.skipped.contextOnly).toBe(1);
    expect(RELATIONSHIP_POLICIES.supported_by?.impactEligible).toBe(false);
  });

  it('skips edges whose endpoints no longer exist', () => {
    const r = run([edge('A', 'GONE')], ['A']);
    expect(r.paths).toHaveLength(0);
    expect(r.skipped.missingEndpoint).toBe(1);
  });

  it('skips edges that need provenance and have none', () => {
    const r = run([edge('A', 'B', { provenanceEvidenceIds: [], reviewedBy: null })], ['A', 'B']);
    expect(r.paths).toHaveLength(0);
    expect(r.skipped.missingProvenance).toBe(1);
  });

  it('accepts reviewer attestation as provenance', () => {
    expect(run([edge('A', 'B', { provenanceEvidenceIds: [], reviewedBy: 'reviewer-1' })], ['A', 'B']).paths).toHaveLength(1);
  });

  it('enforces the depth limit and reports truncation', () => {
    const chain = [edge('A', 'B'), edge('B', 'C'), edge('C', 'D'), edge('D', 'E')];
    const r = run(chain, ['A', 'B', 'C', 'D', 'E'], { maxDepth: 2 });
    expect(r.paths.map(p => p.targetNodeId)).toEqual(['B', 'C']);
    expect(r.truncation.truncated).toBe(true);
    expect(r.truncation.reason).toBe('max_depth');
  });

  it('enforces the node limit and reports truncation', () => {
    const fan = ['B', 'C', 'D', 'E', 'F'].map(t => edge('A', t));
    const r = run(fan, ['A', 'B', 'C', 'D', 'E', 'F'], { maxNodes: 3 });
    expect(r.truncation.truncated).toBe(true);
    expect(r.truncation.reason).toBe('max_nodes');
    expect(r.truncation.nodeCount).toBeLessThanOrEqual(3);
  });

  it('clamps limits to hard caps', () => {
    const r = run([edge('A', 'B')], ['A', 'B'], { maxDepth: 99, maxNodes: 99999 });
    expect(r.truncation.maxDepth).toBe(6);
    expect(r.truncation.maxNodes).toBe(2000);
  });

  it('retains multiple material paths to one target, bounded', () => {
    const r = run([edge('A', 'B', { id: 'ab' }), edge('A', 'C', { id: 'ac' }), edge('B', 'D', { id: 'bd', verificationClass: 'inferred' }), edge('C', 'D', { id: 'cd' })], ['A', 'B', 'C', 'D']);
    const toD = r.paths.filter(p => p.targetNodeId === 'D');
    expect(toD).toHaveLength(2);
    expect(toD.map(p => p.impactClass).sort()).toEqual(['confirmed_dependency', 'possible_exposure']);
    expect(new Set(toD.map(p => p.id)).size).toBe(2);
  });

  it('is reproducible regardless of input order', () => {
    const edges = [edge('A', 'B', { id: 'x1' }), edge('A', 'C', { id: 'x2' }), edge('B', 'D', { id: 'x3' }), edge('C', 'D', { id: 'x4' })];
    const a = run(edges, ['A', 'B', 'C', 'D']);
    const b = run([...edges].reverse(), ['A', 'B', 'C', 'D']);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('graph version changes when edges change', () => {
    const v1 = computeGraphVersion([{ id: 'e1', version: 1, status: 'active', reviewState: 'reviewed' }]);
    const v2 = computeGraphVersion([{ id: 'e1', version: 2, status: 'retracted', reviewState: 'reviewed' }]);
    expect(v1).not.toBe(v2);
    expect(computeGraphVersion([])).toMatch(/^g_/);
  });
});
