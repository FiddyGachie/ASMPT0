import { readFileSync, writeFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { loadPacks, runPack, type Pack, type PackResult } from './runner';

const packs = loadPacks();
const results: PackResult[] = [];

describe('dataset packs: structure and governance', () => {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  const validate = ajv.compile(JSON.parse(readFileSync('datasets/pack.schema.json', 'utf8')));

  it('ships at least nine packs with unique, ordered IDs', () => {
    expect(packs.length).toBeGreaterThanOrEqual(9);
    expect(new Set(packs.map(p => p.id)).size).toBe(packs.length);
  });

  it.each(packs.map(p => [p.id, p] as const))('%s conforms to pack.schema.json', (_id, pack) => {
    expect(validate(pack) ? [] : (validate.errors ?? []).map(e => `${e.instancePath} ${e.message}`)).toEqual([]);
  });

  it('keeps at least four held-out packs, each recorded in the frozen first-run file', () => {
    const held = packs.filter(p => p.heldOut);
    expect(held.length).toBeGreaterThanOrEqual(4);
    const frozen = readFileSync('datasets/HELDOUT_FIRST_RUN.md', 'utf8');
    for (const p of held) {
      expect(frozen, p.id).toContain(p.id);
      expect(p.review.draftedBy, p.id).toMatch(/held-out/);
    }
  });

  it('never claims human review without a named reviewer and a date', () => {
    for (const p of packs) {
      if (p.status === 'human-reviewed') {
        expect(p.review.reviewedBy, p.id).toBeTruthy();
        expect(p.review.reviewedOn, p.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      } else {
        expect(p.review.reviewedBy, p.id).toBeNull();
      }
    }
  });

  it('every pack references only sources, assumptions and nodes that it defines', () => {
    for (const p of packs) {
      const jira = new Set(p.jira.issues.map(i => `jira:${i.key}`));
      const conf = new Set([...p.confluence.pages.map(x => `confluence:${x.id}`), ...(p.change?.confluence ?? []).map(x => `confluence:${x.id}`)]);
      const changed = new Set((p.change?.jira ?? []).map(x => `jira:${x.key}`));
      const sources = new Set([...jira, ...conf, ...changed]);
      const asm = new Set(p.assumptions.map(a => a.ref));
      const nodes = new Set(p.graph.nodes.map(n => `node:${n.ref}`));
      const known = (ref: string): boolean => sources.has(ref) || nodes.has(ref) || (ref.startsWith('assumption:') && asm.has(ref.slice(11)));
      for (const r of p.graph.relationships) {
        expect(known(r.from), `${p.id}: ${r.from}`).toBe(true);
        expect(known(r.to), `${p.id}: ${r.to}`).toBe(true);
      }
      for (const e of [...p.baselineEvidence, ...(p.reviewerEvidence ?? [])]) {
        expect(asm.has(e.assumption), `${p.id}: assumption ${e.assumption}`).toBe(true);
        expect(sources.has(e.source), `${p.id}: ${e.source}`).toBe(true);
      }
    }
  });
});

describe('dataset packs: run end to end through the real services', () => {
  it.each(packs.map(p => [p.id, p] as [string, Pack]))('%s', async (_id, pack) => {
    const result = await runPack(pack);
    results.push(result);
    const failed = result.checks.filter(c => !c.ok);
    expect(failed, `${pack.id} failed checks: ${JSON.stringify(failed)}`).toEqual([]);
    if (result.discovery) {
      const d = result.discovery;
      expect(d.recall, `recall (missed: ${d.missed.join(' | ')})`).toBeGreaterThanOrEqual(pack.thresholds.minRecall);
      expect(d.precision, `precision (false positives: ${d.falsePositives.join(' | ')})`).toBeGreaterThanOrEqual(pack.thresholds.minPrecision);
      expect(d.polarityAccuracy, `polarity (${d.polarityErrors.join(' | ')})`).toBeGreaterThanOrEqual(pack.thresholds.minPolarityAccuracy);
    }
  });

  it('writes the deterministic score report', () => {
    const rows = [...results].sort((a, b) => a.id.localeCompare(b.id));
    const pct = (n: number): string => `${Math.round(n * 100)}%`;
    const table = (set: PackResult[]): string[] => [
      '| Pack | Review | Recall | Precision | Polarity | Checks |',
      '|---|---|---|---|---|---|',
      ...set.map(r => `| ${r.id} | ${r.status === 'human-reviewed' ? 'human reviewed' : 'drafted'} | ${r.discovery ? pct(r.discovery.recall) : 'n/a'} | ${r.discovery ? pct(r.discovery.precision) : 'n/a'} | ${r.discovery ? pct(r.discovery.polarityAccuracy) : 'n/a'} | ${r.checks.filter(c => c.ok).length}/${r.checks.length} |`)
    ];
    const mean = (set: PackResult[], pick: (d: NonNullable<PackResult['discovery']>) => number): string => {
      const scored = set.filter(r => r.discovery);
      return scored.length ? pct(scored.reduce((s, r) => s + pick(r.discovery!), 0) / scored.length) : 'n/a';
    };
    const tuned = rows.filter(r => !r.heldOut);
    const held = rows.filter(r => r.heldOut);
    const detail = (set: PackResult[]): string[] => {
      const out: string[] = [];
      for (const r of set) {
        const d = r.discovery;
        if (!d || (d.missed.length === 0 && d.falsePositives.length === 0 && d.polarityErrors.length === 0)) continue;
        out.push(`### ${r.id}`, '');
        for (const m of d.missed) out.push(`- Missed: ${m}`);
        for (const f of d.falsePositives) out.push(`- Unexpected: ${f}`);
        for (const p of d.polarityErrors) out.push(`- Wrong polarity: ${p}`);
        out.push('');
      }
      return out;
    };
    const lines: string[] = [
      '# Dataset Report',
      '',
      'Generated by `npm test` (tests/datasets/packs.test.ts). Do not edit by hand.',
      '',
      'Scores compare the rule-based discovery (`heuristic_v1`) with **human-authored expectations**. All packs are still *drafted* until a human reviews them, so every score is provisional. The thresholds are regression floors set from observed behaviour, not quality goals.',
      '',
      '## Packs the extraction rules were tuned against (packs 01 to 09)',
      '',
      'Treat these scores as optimistic: the rules were adjusted while looking at these packs.',
      '',
      ...table(tuned),
      '',
      `Mean: recall ${mean(tuned, d => d.recall)}, precision ${mean(tuned, d => d.precision)}, polarity ${mean(tuned, d => d.polarityAccuracy)}.`,
      '',
      '## Held-out packs (written and judged before the first run; rules NOT tuned against them)',
      '',
      'These give the more honest picture. Their first-run results are frozen in `datasets/HELDOUT_FIRST_RUN.md`.',
      '',
      ...table(held),
      '',
      `Mean: recall ${mean(held, d => d.recall)}, precision ${mean(held, d => d.precision)}, polarity ${mean(held, d => d.polarityAccuracy)}.`,
      '',
      '## Where discovery is wrong today',
      '',
      ...detail(rows)
    ];
    writeFileSync('datasets/REPORT.md', `${lines.join('\n')}\n`);
    expect(rows.length).toBe(packs.length);
  });
});


