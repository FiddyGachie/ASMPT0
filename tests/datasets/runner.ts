import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Assumption, Evidence, Investigation, SourceConnection } from '../../src/domain/types';
import { createAssumption, getAssumption } from '../../src/services/assumptionService';
import { startDiscovery } from '../../src/services/discoveryService';
import { reconcile } from '../../src/services/eventService';
import { createEvidence, listEvidence, reviewEvidence } from '../../src/services/evidenceService';
import { createNode, proposeRelationship, reviewRelationship } from '../../src/services/graphService';
import { startInvestigation } from '../../src/services/investigationService';
import { K } from '../../src/services/keys';
import { connectSource, syncSource } from '../../src/services/sourceService';
import { createWorkspace, setMember } from '../../src/services/workspaceService';
import { plainTextFromStorage } from '../../src/infra/http';
import { listAll } from '../../src/ports/repository';
import { makeWorld, type World } from '../helpers/harness';

/* ------------------------------ pack format ------------------------------ */

export interface PackIssue { key: string; id: string; summary: string; status?: string; updated: string; body: string }
export interface PackPage { id: string; title: string; version: number; updated: string; body: string; status?: string }
export type Polarity = 'supports' | 'contradicts' | 'contextual' | 'unknown';
export interface PackEvidence { assumption: string; source: string; polarity: Polarity; title: string; excerpt: string; verified?: boolean }
export interface ExpectedEvidence { source: string; assumption: string; polarity: Polarity; contains: string }
export interface ExpectedCandidate { source: string; contains: string }

export interface Pack {
  id: string;
  title: string;
  status: 'drafted-awaiting-human-review' | 'human-reviewed';
  review: { draftedBy: string; reviewedBy: string | null; reviewedOn: string | null; notes: string };
  synthetic: true;
  /** Written and judged before the first run; extraction rules are never tuned against it. */
  heldOut?: boolean;
  description: string;
  thresholds: { minRecall: number; minPrecision: number; minPolarityAccuracy: number };
  jira: { projectKey: string; issues: PackIssue[] };
  confluence: { spaceKey: string; pages: PackPage[] };
  assumptions: { ref: string; title: string; statement: string; department: string }[];
  graph: {
    nodes: { ref: string; type: 'decision' | 'commitment' | 'milestone' | 'workstream_team'; title: string }[];
    relationships: { from: string; to: string; type: string; class: 'verified' | 'inferred' }[];
  };
  baselineEvidence: PackEvidence[];
  restrictions?: { jiraReaders?: string[]; confluenceReaders?: string[] };
  change?: { jira?: Partial<PackIssue>[]; confluence?: Partial<PackPage>[]; revokeAllAccess?: boolean };
  reviewerEvidence?: PackEvidence[];
  expected: {
    discovery?: { assumptionCandidates: ExpectedCandidate[]; evidence: ExpectedEvidence[]; tolerated?: ExpectedCandidate[] };
    afterChange?: {
      staleEvidence?: string[];
      freshness?: Record<string, string>;
      investigationsOpened?: number;
      assumptionState?: Record<string, string>;
      paths?: Record<string, { confirmed: string[]; possible: string[] }>;
    };
    security?: { minFlagged?: number; noInterventions?: boolean; noRelationships?: boolean; allCandidatesUnreviewed?: boolean };
    access?: { viewerMasked?: string[]; viewerSees?: string[] };
  };
}

export interface Check { name: string; ok: boolean; detail: string }
export interface PackResult {
  id: string;
  title: string;
  status: Pack['status'];
  heldOut: boolean;
  discovery: null | {
    expectedCandidates: number; expectedEvidence: number; produced: number; matched: number; falsePositives: string[]; missed: string[];
    recall: number; precision: number; polarityAccuracy: number; polarityErrors: string[];
  };
  checks: Check[];
  thresholds: Pack['thresholds'];
}

const PACK_DIR = join(process.cwd(), 'datasets', 'packs');

export function loadPacks(): Pack[] {
  return readdirSync(PACK_DIR, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .map(d => JSON.parse(readFileSync(join(PACK_DIR, d.name, 'pack.json'), 'utf8')) as Pack)
    .sort((a, b) => a.id.localeCompare(b.id));
}

/* -------------------------------- execution ------------------------------- */

const ratio = (n: number, d: number): number => (d === 0 ? 1 : Math.round((n / d) * 100) / 100);
const norm = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ');

export async function runPack(pack: Pack): Promise<PackResult> {
  const world = makeWorld();
  const checks: Check[] = [];
  const check = (name: string, ok: boolean, detail = ''): void => void checks.push({ name, ok, detail });
  const admin = (): ReturnType<World['as']> => world.as('user-admin');

  // 1. Sources: load pack documents into the fake Jira/Confluence
  world.jira.projects = [{ id: '10000', key: pack.jira.projectKey, name: `${pack.jira.projectKey} project` }];
  world.confluence.spaces = [{ id: '501', key: pack.confluence.spaceKey, name: `${pack.confluence.spaceKey} space` }];
  world.jira.pageSize = 25;
  for (const i of pack.jira.issues) world.jira.addIssue(i.key, i.summary, i.body, i.updated, i.status ?? 'To Do').id = i.id;
  for (const p of pack.confluence.pages) world.confluence.addPage(p.id, p.title, plainTextFromStorage(p.body), p.version, p.updated, p.status ?? 'current');

  let ws = await createWorkspace(admin(), { name: `Pack ${pack.id}` });
  ws = await setMember(admin(), { workspaceId: ws.id, expectedVersion: ws.version, accountId: 'user-rev', role: 'reviewer' });
  ws = await setMember(admin(), { workspaceId: ws.id, expectedVersion: ws.version, accountId: 'user-viewer', role: 'viewer' });
  const jiraSrc = await connectSource(admin(), { workspaceId: ws.id, provider: 'jira', containerKey: pack.jira.projectKey });
  const confSrc = await connectSource(admin(), { workspaceId: ws.id, provider: 'confluence', containerKey: pack.confluence.spaceKey });
  const sync = async (key: string): Promise<SourceConnection[]> => [
    (await syncSource(admin(), { workspaceId: ws.id, sourceId: jiraSrc.id, idempotencyKey: `j-${key}` })).source,
    (await syncSource(admin(), { workspaceId: ws.id, sourceId: confSrc.id, idempotencyKey: `c-${key}` })).source
  ];
  const first = await sync('base');
  check('baseline sync healthy', first.every(s => s.health === 'ok'), first.map(s => s.health).join(','));

  // 2. Assumptions, nodes, reviewed relationships (the human-curated structure)
  const asm = new Map<string, Assumption>();
  for (const a of pack.assumptions) asm.set(a.ref, await createAssumption(admin(), { workspaceId: ws.id, title: a.title, statement: a.statement, department: a.department, accept: true }));
  const nodeId = new Map<string, { type: string; id: string }>();
  for (const n of pack.graph.nodes) nodeId.set(`node:${n.ref}`, { type: n.type, id: (await createNode(admin(), { workspaceId: ws.id, nodeType: n.type, title: n.title })).id });
  const resolveRef = (ref: string): { type: string; id: string } => {
    if (ref.startsWith('assumption:')) return { type: 'assumption', id: asm.get(ref.slice(11))?.id ?? `missing-${ref}` };
    if (ref.startsWith('jira:')) return { type: 'jira_issue', id: ref.slice(5) };
    if (ref.startsWith('confluence:')) return { type: 'confluence_page', id: ref.slice(11) };
    return nodeId.get(ref) ?? { type: 'milestone', id: `missing-${ref}` };
  };
  for (const r of pack.graph.relationships) {
    const from = resolveRef(r.from);
    const to = resolveRef(r.to);
    const rel = await proposeRelationship(admin(), { workspaceId: ws.id, fromNodeType: from.type, fromNodeId: from.id, toNodeType: to.type, toNodeId: to.id, relationshipType: r.type, rationale: `Pack ${pack.id} curated relationship` });
    await reviewRelationship(world.as('user-rev'), { workspaceId: ws.id, relationshipId: rel.id, expectedVersion: rel.version, decision: r.class, rationale: 'Reviewed as part of pack setup' });
  }

  // 3. Baseline evidence (human-judged polarity), verified by the reviewer
  const addEvidence = async (e: PackEvidence): Promise<Evidence> => {
    const [provider, objectId] = e.source.split(':') as ['jira' | 'confluence', string];
    const created = await createEvidence(admin(), { workspaceId: ws.id, assumptionId: asm.get(e.assumption)?.id ?? 'missing', title: e.title, excerpt: e.excerpt, polarity: e.polarity, provider, objectId });
    if (e.verified === false) return created;
    return (await reviewEvidence(world.as('user-rev'), { workspaceId: ws.id, evidenceId: created.id, expectedVersion: created.version, reviewState: 'verified', rationale: 'Checked against the source document' })).evidence;
  };
  for (const e of pack.baselineEvidence) await addEvidence(e);

  // 4. Discovery quality against the human-authored expectations
  let discovery: PackResult['discovery'] = null;
  const knownAssumptions = new Set((await listAll<Assumption>(world.repo, K.assumptionPrefix(ws.id))).map(a => a.id));
  const knownEvidence = new Set((await listAll<Evidence>(world.repo, K.evidencePrefix(ws.id))).map(e => e.id));
  const run = await startDiscovery(admin(), { workspaceId: ws.id, idempotencyKey: 'disc-1' });
  const newAssumptions = (await listAll<Assumption>(world.repo, K.assumptionPrefix(ws.id))).filter(a => !knownAssumptions.has(a.id));
  const newEvidence = (await listAll<Evidence>(world.repo, K.evidencePrefix(ws.id))).filter(e => !knownEvidence.has(e.id));
  const exp = pack.expected.discovery;
  if (exp) {
    const srcOf = (r: { sourceRefs: { provider: string; objectId: string }[] }): string => `${r.sourceRefs[0]?.provider}:${r.sourceRefs[0]?.objectId}`;
    const matchedCandidates = new Set<number>();
    const missed: string[] = [];
    const falsePositives: string[] = [];
    exp.assumptionCandidates.forEach((e, i) => {
      const hit = newAssumptions.find(a => srcOf(a) === e.source && norm(a.statement).includes(norm(e.contains)));
      if (hit) matchedCandidates.add(i);
      else missed.push(`assumption ${e.source}: "${e.contains}"`);
    });
    for (const a of newAssumptions) {
      const ok = exp.assumptionCandidates.some(e => srcOf(a) === e.source && norm(a.statement).includes(norm(e.contains))) || (exp.tolerated ?? []).some(t => srcOf(a) === t.source && norm(a.statement).includes(norm(t.contains)));
      if (!ok) falsePositives.push(`assumption ${srcOf(a)}: "${a.statement.slice(0, 90)}"`);
    }
    let evidenceMatched = 0;
    let polarityRight = 0;
    const polarityErrors: string[] = [];
    for (const e of exp.evidence) {
      const hit = newEvidence.find(x => `${x.sourceRef.provider}:${x.sourceRef.objectId}` === e.source && x.assumptionId === asm.get(e.assumption)?.id && norm(x.excerpt).includes(norm(e.contains)));
      if (!hit) {
        missed.push(`evidence ${e.source} -> ${e.assumption}: "${e.contains}"`);
        continue;
      }
      evidenceMatched += 1;
      if (hit.polarity === e.polarity) polarityRight += 1;
      else polarityErrors.push(`${e.source} "${e.contains}": expected ${e.polarity}, got ${hit.polarity}`);
    }
    for (const x of newEvidence) {
      const source = `${x.sourceRef.provider}:${x.sourceRef.objectId}`;
      const ok = exp.evidence.some(e => e.source === source && x.assumptionId === asm.get(e.assumption)?.id && norm(x.excerpt).includes(norm(e.contains))) || (exp.tolerated ?? []).some(t => t.source === source && norm(x.excerpt).includes(norm(t.contains)));
      if (!ok) falsePositives.push(`evidence ${source}: "${x.excerpt.slice(0, 90)}"`);
    }
    const expectedTotal = exp.assumptionCandidates.length + exp.evidence.length;
    const matched = matchedCandidates.size + evidenceMatched;
    const produced = newAssumptions.length + newEvidence.length;
    discovery = {
      expectedCandidates: exp.assumptionCandidates.length, expectedEvidence: exp.evidence.length, produced, matched, falsePositives, missed,
      recall: ratio(matched, expectedTotal), precision: ratio(produced - falsePositives.length, produced), polarityAccuracy: ratio(polarityRight, evidenceMatched), polarityErrors
    };
  }
  // Discovery never activates or verifies anything, in every pack.
  check('discovery output is candidate/unreviewed only', newAssumptions.every(a => a.lifecycleState === 'candidate') && newEvidence.every(e => e.reviewState === 'unreviewed'));
  check('discovery created no relationships or interventions', (await world.repo.list(K.interventionPrefix(ws.id))).entries.length === 0 && (await listAll(world.repo, K.relationshipPrefix(ws.id))).length === pack.graph.relationships.length);

  // 5. Security expectations
  const sec = pack.expected.security;
  if (sec) {
    if (sec.minFlagged !== undefined) check(`flagged instruction-like sources >= ${sec.minFlagged}`, run.counts.flaggedInjection >= sec.minFlagged, `flagged ${run.counts.flaggedInjection}`);
    if (sec.noInterventions) check('no interventions created', (await world.repo.list(K.interventionPrefix(ws.id))).entries.length === 0);
    if (sec.noRelationships) check('no relationships beyond the curated ones', (await listAll(world.repo, K.relationshipPrefix(ws.id))).length === pack.graph.relationships.length);
    if (sec.allCandidatesUnreviewed) check('every discovered record is unreviewed', newAssumptions.every(a => a.lifecycleState === 'candidate') && newEvidence.every(e => e.reviewState === 'unreviewed'));
  }

  // 6. Per-viewer access masking
  if (pack.restrictions) {
    if (pack.restrictions.jiraReaders) world.jira.readers = new Set(pack.restrictions.jiraReaders);
    if (pack.restrictions.confluenceReaders) world.confluence.readers = new Set(pack.restrictions.confluenceReaders);
    const acc = pack.expected.access;
    if (acc) {
      const seen = (await listEvidence(world.as('user-viewer'), { workspaceId: ws.id, limit: 100 })).items;
      const find = (src: string) => seen.filter(e => `${e.sourceRef.provider}:${e.sourceRef.objectId}` === src && e.reviewState === 'verified');
      for (const s of acc.viewerMasked ?? []) check(`viewer cannot read ${s}`, find(s).length > 0 && find(s).every(e => e.excerpt === null), JSON.stringify(find(s).map(e => e.viewerAccess)));
      for (const s of acc.viewerSees ?? []) check(`viewer can read ${s}`, find(s).length > 0 && find(s).every(e => e.excerpt !== null));
    }
    world.jira.readers = undefined;
    world.confluence.readers = undefined;
  }

  // 7. A change happens in the sources
  const after = pack.expected.afterChange;
  if (pack.change) {
    for (const c of pack.change.jira ?? []) {
      const cur = world.jira.issues.get(c.key ?? '');
      if (cur) world.jira.addIssue(cur.key, c.summary ?? cur.summary, c.body ?? cur.bodyText, c.updated ?? cur.updated, c.status ?? cur.status).id = cur.id;
      else if (c.key) world.jira.addIssue(c.key, c.summary ?? '', c.body ?? '', c.updated ?? '2026-01-01T00:00:00.000+0000').id = c.id ?? '9000';
    }
    for (const c of pack.change.confluence ?? []) {
      const cur = world.confluence.pages.get(c.id ?? '');
      world.confluence.addPage(c.id ?? '', c.title ?? cur?.title ?? '', c.body !== undefined ? plainTextFromStorage(c.body) : (cur?.bodyText ?? ''), c.version ?? (cur?.versionNumber ?? 0) + 1, c.updated ?? '2026-01-01T00:00:00.000Z', c.status ?? cur?.status ?? 'current');
    }
    if (pack.change.revokeAllAccess) {
      world.jira.readers = new Set(['nobody']);
      world.confluence.readers = new Set(['nobody']);
    }
    const second = await sync('change');
    if (pack.change.revokeAllAccess) check('revoked access reported as access_lost', second.every(s => s.health === 'access_lost'), second.map(s => s.health).join(','));
    await reconcile(world.as('system'));
    world.jira.readers = undefined;
    world.confluence.readers = undefined;
  }
  const allEvidence = async (): Promise<Evidence[]> => listAll<Evidence>(world.repo, K.evidencePrefix(ws.id));
  if (after) {
    const evidence = await allEvidence();
    const bySource = (s: string): Evidence[] => evidence.filter(e => `${e.sourceRef.provider}:${e.sourceRef.objectId}` === s && e.extractionMethod === 'manual');
    for (const s of after.staleEvidence ?? []) check(`evidence from ${s} becomes stale`, bySource(s).length > 0 && bySource(s).every(e => e.freshnessState === 'stale'), bySource(s).map(e => e.freshnessState).join(','));
    for (const [s, f] of Object.entries(after.freshness ?? {})) check(`evidence from ${s} is ${f}`, bySource(s).length > 0 && bySource(s).every(e => e.freshnessState === f), bySource(s).map(e => e.freshnessState).join(','));
  }
  for (const e of pack.reviewerEvidence ?? []) await addEvidence(e);

  // 8. Outcomes: lifecycle, investigations and exposure paths
  if (after?.assumptionState) {
    for (const [ref, state] of Object.entries(after.assumptionState)) {
      const a = asm.get(ref);
      const got = a ? (await getAssumption(admin(), { workspaceId: ws.id, assumptionId: a.id })).assumption.lifecycleState : 'missing';
      check(`assumption ${ref} is ${state}`, got === state, `got ${got}`);
    }
  }
  const investigations = (await listAll<Investigation>(world.repo, K.investigationPrefix(ws.id)));
  if (after?.investigationsOpened !== undefined) check(`source change opened ${after.investigationsOpened} investigation(s)`, investigations.filter(i => i.triggerType === 'source_changed').length === after.investigationsOpened, `got ${investigations.filter(i => i.triggerType === 'source_changed').length}`);
  for (const [ref, want] of Object.entries(after?.paths ?? {})) {
    const a = asm.get(ref);
    if (!a) {
      check(`paths for ${ref}`, false, 'unknown assumption');
      continue;
    }
    const { investigation } = await startInvestigation(admin(), { workspaceId: ws.id, assumptionId: a.id, idempotencyKey: `paths-${ref}` });
    const ids = (refs: string[]): string[] => refs.map(r => resolveRef(r).id).sort();
    const got = (cls: string): string[] => investigation.impactPaths.filter(p => p.impactClass === cls).map(p => p.targetNodeId).sort();
    check(`confirmed exposure for ${ref}`, JSON.stringify(got('confirmed_dependency')) === JSON.stringify(ids(want.confirmed)), `got ${got('confirmed_dependency').length}, want ${want.confirmed.length}`);
    check(`possible exposure for ${ref}`, JSON.stringify(got('possible_exposure')) === JSON.stringify(ids(want.possible)), `got ${got('possible_exposure').length}, want ${want.possible.length}`);
  }
  return { id: pack.id, title: pack.title, status: pack.status, heldOut: pack.heldOut === true, discovery, checks, thresholds: pack.thresholds };
}



