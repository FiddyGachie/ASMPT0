import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { LABEL, buildPlan, describePlan, loadPackFile } from '../../scripts/dataset-loader.mjs';
import { loadPacks } from './runner';

const run = (args: string[], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, ['scripts/dataset-loader.mjs', ...args], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', ...env } });

describe('dataset loader (real-site loader, planning and safety only; no network in tests)', () => {
  it('plans every pack baseline with prefixed titles and a recognisable label', () => {
    for (const pack of loadPacks()) {
      const plan = buildPlan(pack, { phase: 'baseline' });
      expect(plan.filter(s => s.action === 'create-jira-issue')).toHaveLength(pack.jira.issues.length);
      expect(plan.filter(s => s.action === 'create-confluence-page')).toHaveLength(pack.confluence.pages.length);
      for (const s of plan) {
        const body = s.body as { fields?: { summary: string; labels: string[] }; title?: string };
        if (body.fields) {
          expect(body.fields.summary.startsWith(`[DATASET ${pack.id}]`)).toBe(true);
          expect(body.fields.labels).toContain(LABEL);
        }
        if (body.title) expect(body.title.startsWith(`[DATASET ${pack.id}]`)).toBe(true);
      }
    }
  });

  it('plans the supplier-delay change: update a ticket, create a status page, revise the plan page', () => {
    const pack = loadPackFile('01-supplier-delay');
    const plan = buildPlan(pack, { phase: 'change' });
    expect(plan.map(s => `${s.action} ${s.logical}`)).toEqual(['update-jira-issue jira:ERP-12', 'create-confluence-page confluence:303', 'update-confluence-page confluence:301']);
    expect(describePlan(pack, plan)).toContain('drafted-awaiting-human-review');
  });

  it('maps trashing and access revocation, and honours project/space overrides', () => {
    const trash = buildPlan(loadPackFile('08-restricted-and-deleted'), { phase: 'change' });
    expect(trash.map(s => s.action)).toEqual(['trash-confluence-page']);
    const revoke = buildPlan(loadPackFile('09-access-revoked'), { phase: 'change' });
    expect(revoke).toEqual([expect.objectContaining({ action: 'manual' })]);
    const plan = buildPlan(loadPackFile('01-supplier-delay'), { phase: 'baseline', jiraProject: 'MYPROJ', confluenceSpace: 'MYSPACE' });
    expect((plan[0]?.body as { fields: { project: { key: string } } }).fields.project.key).toBe('MYPROJ');
    expect((plan.find(s => s.action === 'create-confluence-page')?.body as { spaceKey: string }).spaceKey).toBe('MYSPACE');
  });

  it('dry run prints the plan and sends nothing', () => {
    const r = run(['01-supplier-delay']);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('create-jira-issue jira:ERP-12');
    expect(r.stdout).toContain('Dry run only');
  });

  it('refuses to write without credentials in the environment, and without an exact site confirmation', () => {
    const noEnv = run(['01-supplier-delay', '--apply', '--confirm-site', 'x.atlassian.net']);
    expect(noEnv.status).toBe(1);
    expect(noEnv.stderr).toMatch(/Set ATLASSIAN_SITE, ATLASSIAN_EMAIL, ATLASSIAN_API_TOKEN/);
    const env = { ATLASSIAN_SITE: 'dev.atlassian.net', ATLASSIAN_EMAIL: 'me@example.com', ATLASSIAN_API_TOKEN: 'super-secret-token-value' };
    const wrong = run(['01-supplier-delay', '--apply', '--confirm-site', 'prod.atlassian.net'], env);
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toMatch(/must exactly match/);
    expect(wrong.stdout + wrong.stderr).not.toContain('super-secret-token-value');
    const missingConfirm = run(['01-supplier-delay', '--apply'], env);
    expect(missingConfirm.status).toBe(1);
  });

  it('rejects unknown packs and phases clearly', () => {
    expect(run(['no-such-pack']).status).toBe(1);
    expect(run(['01-supplier-delay', '--phase', 'weird']).stderr).toMatch(/--phase must be/);
  });
});
