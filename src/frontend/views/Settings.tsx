import { useState, type ReactNode } from 'react';
import { call } from '../api';
import { HelpTip } from '../help';
import type { AppCtx } from '../types';
import { Button, Dialog, ErrorBox, Field, useAction } from '../ui';

const SCOPES: { scope: string; why: string }[] = [
  { scope: 'storage:app', why: 'Stores workspaces, assumptions, evidence, relationships, investigations, audit events and sync checkpoints in Forge storage for this installation.' },
  { scope: 'read:jira-work', why: 'Lists projects you can see, reads issues of connected projects as you, checks your create-issue permission, and receives Jira issue events.' },
  { scope: 'write:jira-work', why: 'Creates one Jira issue only after a person approves its exact preview.' },
  { scope: 'read:confluence-content.all', why: 'Reads pages of connected Confluence spaces as you, so page restrictions apply.' },
  { scope: 'read:confluence-space.summary', why: 'Lists spaces you can see so you can choose which to connect.' },
  { scope: 'read:confluence-content.summary', why: 'Receives Confluence page update events.' },
  { scope: 'read:graph:issue:jira', why: 'Teamwork Graph (optional): finds Jira issues related to a synced issue (blocks, child, parent). Also reads goal links for the investigation view. Read-only, as you.' },
  { scope: 'read:graph:page:confluence', why: 'Teamwork Graph (optional): finds Confluence pages linked from a synced page. Read-only, as you.' },
  { scope: 'read:graph:goal:atlassian', why: 'Teamwork Graph (optional): reads which goals are linked to a Jira work item when you view goal exposure in an investigation. Read-only, as you.' }
];

export function SettingsView({ app, rovoEnabled }: { app: AppCtx; rovoEnabled: boolean }): ReactNode {
  return (
    <>
      <section className="card" aria-labelledby="cap-h">
        <h2 id="cap-h">Capabilities</h2>
        <table>
          <thead><tr><th>Capability</th><th>Status</th></tr></thead>
          <tbody>
            <tr><td>Core assumption intelligence</td><td>Available. Does not depend on any optional integration.</td></tr>
            <tr><td>Rovo investigator agent</td><td>{rovoEnabled ? 'Enabled for this installation. Read-only tools plus proposals that need human approval.' : 'Disabled. Set the ASMPT0_FEATURE_ROVO app variable to true and redeploy to enable it. Requires Rovo on your site.'}</td></tr>
            <tr><td>Teamwork Graph (Forge Preview)</td><td>{app.features.teamworkGraph ? 'Enabled. Relationship Explorer suggests relationships from Teamwork Graph links. Investigations show which goals are reached through exposed work. All Teamwork Graph results are read-only and not reviewed in ASMPT0.' : 'Disabled. Set the ASMPT0_FEATURE_TWG app variable to true and redeploy to enable it. Needs the two read:graph scopes granted by a site admin.'}</td></tr>
            <tr><td>MCP server (rovo:mcp, Forge Preview)</td><td>Implemented. Exposes eight read-only ASMPT0 tools to custom agents in Rovo Studio and, once a site admin enables it, to any MCP-compatible client. No mutating tools are exposed. Connect via Apps in Atlassian Administration.</td></tr>
          </tbody>
        </table>
      </section>
      <section className="card" aria-labelledby="sc-h">
        <h2 id="sc-h">Permissions this app requests</h2>
        <table><thead><tr><th>Scope</th><th>Purpose</th></tr></thead><tbody>{SCOPES.map(s => <tr key={s.scope}><td><code>{s.scope}</code></td><td>{s.why}</td></tr>)}</tbody></table>
        <p className="muted">ASMPT0 reads Jira and Confluence as the person using it, so source permissions apply. Scheduled reconciliation has no user and only checks version and existence of objects already linked as evidence; it never reads content.</p>
      </section>
      <Data app={app} />
      <Demo app={app} />
      <section className="card" aria-labelledby="lim-h">
        <h2 id="lim-h">Known limitations</h2>
        <ul>
          <li>Events and scheduled checks can be delayed, duplicated or missed. Last successful sync is always shown; nothing is promised to be instantaneous.</li>
          <li>Candidate extraction is rule-based (heuristic_v1), not an LLM. On informal, held-out test documents it found about 40% of what a person would pick up, and labelled polarity correctly about half the time. It does best on explicit wording ("we assume", "delayed") and worst on numbers and casual phrasing. Treat it as a helper; reviewers must read the sources.</li>
          <li>Forge storage has no conditional update; concurrent edits are guarded by short locks and expected versions.</li>
          <li>Per-workspace limits: 1,000 assumptions, 2,000 relationships, 2,000 cached work items, 20 sources.</li>
          <li>ASMPT0 makes no compliance certification claims.</li>
        </ul>
      </section>
    </>
  );
}

function Data({ app }: { app: AppCtx }): ReactNode {
  const act = useAction();
  const [exported, setExported] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [name, setName] = useState('');
  if (!app.can('admin')) return <section className="card"><h2>Data</h2><p className="muted">Export and deletion need the admin role.</p></section>;
  return (
    <section className="card" aria-labelledby="d-h">
      <h2 id="d-h">Data</h2>
      <p className="muted">Stored: bounded excerpts, source references and IDs, not whole documents. Audit events are removed with the workspace; a tombstone event without content is kept installation-wide.</p>
      <div className="row">
        <Button busy={act.busy} onClick={() => void act.run(async () => {
          const data = await call<unknown>('workspace.export', { workspaceId: app.workspace.id });
          setExported(URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })));
        })}>Prepare export</Button>
        {exported ? <a className="btn primary" href={exported} download={`asmpt0-${app.workspace.id}.json`}>Download export</a> : null}
        <Button kind="danger" onClick={() => setDeleting(true)}>Delete workspace…</Button>
      </div>
      {act.error ? <ErrorBox error={act.error} /> : null}
      {deleting ? (
        <Dialog title="Delete workspace" onClose={() => setDeleting(false)}>
          <p>This permanently deletes every record in <strong>{app.workspace.name}</strong>. It cannot be undone.</p>
          <Field label="Type the workspace name to confirm"><input value={name} onChange={e => setName(e.target.value)} /></Field>
          <div className="actions"><Button onClick={() => setDeleting(false)}>Cancel</Button><Button kind="danger" busy={act.busy} disabled={name !== app.workspace.name} onClick={() => void act.run(async () => { await call('workspace.delete', { workspaceId: app.workspace.id, confirmName: name }); localStorage.removeItem('asmpt0.workspace'); location.reload(); })}>Delete permanently</Button></div>
        </Dialog>
      ) : null}
    </section>
  );
}

function Demo({ app }: { app: AppCtx }): ReactNode {
  const act = useAction();
  const [done, setDone] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const isDemo = app.workspace.synthetic;
  return (
    <section className="card" aria-labelledby="demo-h">
      <h2 id="demo-h">Synthetic demo <HelpTip topic="demo" /></h2>
      <p className="muted">An isolated, clearly labelled namespace (<code>asmpt0-demo-erp-modernisation-v1</code>). Its challenge state and impact paths are calculated by the same engine as live data. Reset removes only this namespace.</p>
      <div className="row">
        <Button busy={act.busy} onClick={() => void act.run(async () => { await call('demo.install'); setDone('Demo installed. Select it in the workspace switcher after reload.'); setTimeout(() => location.reload(), 800); })}>{isDemo ? 'Reinstall demo (resets it first)' : 'Install demo'}</Button>
        {isDemo ? <Button kind="danger" onClick={() => setConfirm(true)}>Reset demo namespace…</Button> : null}
      </div>
      {done ? <div className="notice ok" role="status">{done}</div> : null}
      {act.error ? <ErrorBox error={act.error} /> : null}
      {confirm ? (
        <Dialog title="Reset demo namespace" onClose={() => setConfirm(false)}>
          <p>Removes only the synthetic demo workspace and its records. Live workspaces are not touched.</p>
          <div className="actions"><Button onClick={() => setConfirm(false)}>Cancel</Button><Button kind="danger" busy={act.busy} onClick={() => void act.run(async () => { await call('demo.reset', { confirmNamespace: app.workspace.namespace ?? '' }); localStorage.removeItem('asmpt0.workspace'); location.reload(); })}>Reset demo</Button></div>
        </Dialog>
      ) : null}
    </section>
  );
}




