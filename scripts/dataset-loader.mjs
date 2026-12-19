#!/usr/bin/env node
/**
 * Loads a dataset pack into a REAL Atlassian development site so the tenant checklist can run on believable data.
 *
 *   node scripts/dataset-loader.mjs <pack-id> [--phase baseline|change] [--apply --confirm-site <site>] [--cleanup]
 *
 * Environment (never put these in files or chat):
 *   ATLASSIAN_SITE        e.g. yourdevsite.atlassian.net
 *   ATLASSIAN_EMAIL       account that owns the API token
 *   ATLASSIAN_API_TOKEN   https://id.atlassian.com/manage-profile/security/api-tokens
 *   DATASET_JIRA_PROJECT      optional: real project key to use instead of the pack's logical key
 *   DATASET_CONFLUENCE_SPACE  optional: real space key to use instead of the pack's logical key
 *
 * Safe by default: without --apply it only prints the plan. Writing requires --apply AND --confirm-site matching ATLASSIAN_SITE.
 * Everything created is prefixed "[DATASET <pack-id>]" and labelled so it is recognisable. The loader never deletes
 * anything except items recorded in its own mapping file (datasets/.loaded/<pack-id>.json) when --cleanup is given.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const LABEL = 'asmpt0-dataset';

export function loadPackFile(id, root = process.cwd()) {
  return JSON.parse(readFileSync(join(root, 'datasets', 'packs', id, 'pack.json'), 'utf8'));
}

const adf = text => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const prefix = pack => `[DATASET ${pack.id}]`;
const storageBody = body => (/<[a-z][\s\S]*>/i.test(body) ? body : `<p>${body.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])}</p>`);

/**
 * Pure planning step (unit tested). Returns the ordered list of API calls that would be made.
 * `needsCurrent` marks steps whose body depends on live data (page version) and is completed at run time.
 */
export function buildPlan(pack, { phase = 'baseline', jiraProject, confluenceSpace } = {}) {
  const project = jiraProject || pack.jira.projectKey;
  const space = confluenceSpace || pack.confluence.spaceKey;
  const steps = [];
  if (phase === 'baseline') {
    for (const i of pack.jira.issues) {
      steps.push({
        action: 'create-jira-issue',
        logical: `jira:${i.key}`,
        method: 'POST',
        path: '/rest/api/3/issue',
        body: { fields: { project: { key: project }, issuetype: { name: 'Task' }, summary: `${prefix(pack)} ${i.summary}`, description: adf(i.body), labels: [LABEL, pack.id.replace(/[^A-Za-z0-9_-]/g, '-')] } }
      });
    }
    for (const p of pack.confluence.pages) {
      steps.push({
        action: 'create-confluence-page',
        logical: `confluence:${p.id}`,
        method: 'POST',
        path: '/wiki/api/v2/pages',
        needsCurrent: ['spaceId'],
        body: { spaceKey: space, status: 'current', title: `${prefix(pack)} ${p.title}`, body: { representation: 'storage', value: storageBody(p.body) } }
      });
    }
  } else {
    const known = new Set([...pack.jira.issues.map(i => `jira:${i.key}`), ...pack.confluence.pages.map(p => `confluence:${p.id}`)]);
    for (const c of pack.change?.jira ?? []) {
      const logical = `jira:${c.key}`;
      const fields = {};
      if (c.summary) fields.summary = `${prefix(pack)} ${c.summary}`;
      if (c.body) fields.description = adf(c.body);
      if (known.has(logical)) steps.push({ action: 'update-jira-issue', logical, method: 'PUT', path: '/rest/api/3/issue/{key}', body: { fields } });
    }
    for (const c of pack.change?.confluence ?? []) {
      const logical = `confluence:${c.id}`;
      if (!known.has(logical)) {
        steps.push({ action: 'create-confluence-page', logical, method: 'POST', path: '/wiki/api/v2/pages', needsCurrent: ['spaceId'], body: { spaceKey: space, status: 'current', title: `${prefix(pack)} ${c.title}`, body: { representation: 'storage', value: storageBody(c.body ?? '') } } });
      } else if (c.status === 'trashed' || c.status === 'deleted') {
        steps.push({ action: 'trash-confluence-page', logical, method: 'DELETE', path: '/wiki/api/v2/pages/{id}' });
      } else {
        steps.push({ action: 'update-confluence-page', logical, method: 'PUT', path: '/wiki/api/v2/pages/{id}', needsCurrent: ['version', 'title'], body: { status: 'current', ...(c.title ? { title: `${prefix(pack)} ${c.title}` } : {}), body: { representation: 'storage', value: storageBody(c.body ?? '') } } });
      }
    }
    if (pack.change?.revokeAllAccess) steps.push({ action: 'manual', logical: '-', note: 'Revoke the syncing user\'s access to the project/space in Atlassian admin, then sync again in ASMPT0.' });
  }
  return steps;
}

export function describePlan(pack, steps) {
  return [`Pack ${pack.id}: ${pack.title}`, `Review status: ${pack.status}`, ...steps.map((s, n) => `${String(n + 1).padStart(2, ' ')}. ${s.action} ${s.logical}${s.path ? ` (${s.method} ${s.path})` : ''}${s.note ? ` ${s.note}` : ''}`)].join('\n');
}

class Client {
  constructor({ site, email, token }) {
    this.base = `https://${site}`;
    this.auth = `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`;
  }
  async call(method, path, body) {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const res = await fetch(`${this.base}${path}`, { method, headers: { Authorization: this.auth, Accept: 'application/json', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      if (res.status === 429 && attempt < 3) {
        await new Promise(r => setTimeout(r, Math.min(30, Number(res.headers.get('retry-after')) || 2) * 1000));
        continue;
      }
      const text = await res.text();
      if (!res.ok) throw new Error(`${method} ${path} failed with HTTP ${res.status}`); // never echo bodies or headers
      return text ? JSON.parse(text) : {};
    }
    throw new Error(`${method} ${path} kept being rate limited`);
  }
}

async function main(argv, env) {
  const args = argv.slice(2);
  const id = args.find(a => !a.startsWith('--'));
  const flag = name => args.includes(`--${name}`);
  const value = name => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
  if (!id) throw new Error('Usage: node scripts/dataset-loader.mjs <pack-id> [--phase baseline|change] [--apply --confirm-site <site>] [--cleanup]');
  const pack = loadPackFile(id);
  const phase = value('phase') ?? 'baseline';
  if (!['baseline', 'change'].includes(phase)) throw new Error('--phase must be baseline or change');
  const plan = buildPlan(pack, { phase, jiraProject: env.DATASET_JIRA_PROJECT, confluenceSpace: env.DATASET_CONFLUENCE_SPACE });
  const mapFile = join('datasets', '.loaded', `${pack.id}.json`);
  console.log(describePlan(pack, plan));
  if (!flag('apply') && !flag('cleanup')) {
    console.log('\nDry run only. Nothing was sent. Add --apply --confirm-site <your site> to write.');
    return;
  }
  const missing = ['ATLASSIAN_SITE', 'ATLASSIAN_EMAIL', 'ATLASSIAN_API_TOKEN'].filter(k => !env[k]);
  if (missing.length) throw new Error(`Set ${missing.join(', ')} in your shell first. They are not read from files.`);
  if (value('confirm-site') !== env.ATLASSIAN_SITE) throw new Error('Refusing to write: --confirm-site must exactly match ATLASSIAN_SITE.');
  const client = new Client({ site: env.ATLASSIAN_SITE, email: env.ATLASSIAN_EMAIL, token: env.ATLASSIAN_API_TOKEN });
  const mapping = existsSync(mapFile) ? JSON.parse(readFileSync(mapFile, 'utf8')) : {};

  if (flag('cleanup')) {
    for (const [logical, real] of Object.entries(mapping)) {
      if (real.kind === 'jira') await client.call('DELETE', `/rest/api/3/issue/${encodeURIComponent(real.key)}`);
      else await client.call('DELETE', `/wiki/api/v2/pages/${encodeURIComponent(real.id)}`);
      console.log(`removed ${logical} -> ${real.key ?? real.id}`);
    }
    writeFileSync(mapFile, '{}\n');
    return;
  }

  const spaceKey = env.DATASET_CONFLUENCE_SPACE || pack.confluence.spaceKey;
  let spaceId;
  const getSpaceId = async () => (spaceId ??= (await client.call('GET', `/wiki/api/v2/spaces?keys=${encodeURIComponent(spaceKey)}&limit=1`)).results?.[0]?.id);
  for (const step of plan) {
    if (step.action === 'manual') { console.log(`MANUAL: ${step.note}`); continue; }
    if (step.action === 'create-jira-issue') {
      const out = await client.call('POST', step.path, step.body);
      mapping[step.logical] = { kind: 'jira', key: out.key, id: out.id };
    } else if (step.action === 'create-confluence-page') {
      const sid = await getSpaceId();
      if (!sid) throw new Error(`Confluence space ${spaceKey} was not found or is not visible to this account.`);
      const rest = { ...step.body };
      delete rest.spaceKey;
      const out = await client.call('POST', step.path, { ...rest, spaceId: sid });
      mapping[step.logical] = { kind: 'confluence', id: out.id };
    } else if (step.action === 'update-jira-issue') {
      await client.call('PUT', step.path.replace('{key}', encodeURIComponent(mapping[step.logical].key)), step.body);
    } else if (step.action === 'update-confluence-page') {
      const real = mapping[step.logical];
      const cur = await client.call('GET', `/wiki/api/v2/pages/${encodeURIComponent(real.id)}`);
      await client.call('PUT', `/wiki/api/v2/pages/${encodeURIComponent(real.id)}`, { id: real.id, ...step.body, title: step.body.title ?? cur.title, version: { number: (cur.version?.number ?? 1) + 1 } });
    } else if (step.action === 'trash-confluence-page') {
      await client.call('DELETE', `/wiki/api/v2/pages/${encodeURIComponent(mapping[step.logical].id)}`);
    }
    console.log(`done: ${step.action} ${step.logical}${mapping[step.logical] ? ` -> ${mapping[step.logical].key ?? mapping[step.logical].id}` : ''}`);
    await new Promise(r => setTimeout(r, 300));
  }
  mkdirSync(join('datasets', '.loaded'), { recursive: true });
  writeFileSync(mapFile, `${JSON.stringify(mapping, null, 2)}\n`);
  console.log(`\nMapping saved to ${mapFile}. Use the real keys/IDs above when you add evidence in ASMPT0.`);
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('dataset-loader.mjs')) {
  main(process.argv, process.env).catch(error => {
    console.error(`Error: ${error.message}`);
    process.exitCode = 1;
  });
}

