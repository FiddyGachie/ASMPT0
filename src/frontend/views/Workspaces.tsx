import { HelpTip } from '../help';
import { useState, type ReactNode } from 'react';
import { call, formatDate, newKey } from '../api';
import type { AppCtx, Role, SourceConnection, SyncResult, Workspace } from '../types';
import { Button, Dialog, Empty, ErrorBox, Field, Gate, Pill, useAction, useLoad } from '../ui';

const ROLES: Role[] = ['viewer', 'contributor', 'reviewer', 'approver', 'admin'];
const ROLE_HELP: Record<Role, string> = {
  viewer: 'Read only',
  contributor: 'Record assumptions, evidence, proposals; run sync and discovery',
  reviewer: 'Also verify evidence and relationships, decide lifecycle and paths',
  approver: 'Also approve and execute Jira interventions',
  admin: 'Also manage sources, members, export and deletion'
};

export function WorkspacesView({ app }: { app: AppCtx }): ReactNode {
  return (
    <>
      <Details app={app} />
      <Sources app={app} />
      <Members app={app} />
    </>
  );
}

function Details({ app }: { app: AppCtx }): ReactNode {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(app.workspace.name);
  const [description, setDescription] = useState(app.workspace.description);
  const act = useAction();
  return (
    <section className="card" aria-labelledby="w-h">
      <div className="row between"><h2 id="w-h">{app.workspace.name}</h2>{app.can('admin') && !editing ? <Button onClick={() => setEditing(true)}>Edit details</Button> : null}</div>
      {editing ? (
        <form onSubmit={e => { e.preventDefault(); void act.run(async () => { await call('workspace.update', { workspaceId: app.workspace.id, expectedVersion: app.workspace.version, name, description }); setEditing(false); app.reloadWorkspace(); }); }}>
          <Field label="Name"><input value={name} onChange={e => setName(e.target.value)} minLength={3} maxLength={120} required /></Field>
          <Field label="Description"><textarea value={description} onChange={e => setDescription(e.target.value)} maxLength={2000} rows={3} /></Field>
          {act.error ? <ErrorBox error={act.error} /> : null}
          <div className="actions"><Button onClick={() => setEditing(false)}>Cancel</Button><Button type="submit" kind="primary" busy={act.busy}>Save</Button></div>
        </form>
      ) : <p>{app.workspace.description || <span className="muted">No description.</span>}</p>}
    </section>
  );
}

function Sources({ app }: { app: AppCtx }): ReactNode {
  const load = useLoad(() => call<{ items: SourceConnection[] }>('source.listStatus', { workspaceId: app.workspace.id }), [app.workspace.id]);
  const [adding, setAdding] = useState(false);
  const sync = useAction();
  const [last, setLast] = useState<SyncResult | null>(null);
  return (
    <section className="card" aria-labelledby="s-h">
      <div className="row between"><div><h2 id="s-h">Sources <HelpTip topic="workspaces" /></h2><p className="muted">Only the Jira projects and Confluence spaces you connect are read, using the permissions of the person who runs a sync.</p></div>
        {app.can('admin') ? <Button kind="primary" onClick={() => setAdding(true)}>Connect source</Button> : null}</div>
      {sync.error ? <ErrorBox error={sync.error} /> : null}
      {last ? <div className={`notice ${last.job.status === 'succeeded' ? 'ok' : 'error'}`} role="status">Sync {last.job.status}: {String(last.job.summary.new ?? 0)} new, {String(last.job.summary.changed ?? 0)} changed, {String(last.job.summary.unchanged ?? 0)} unchanged{last.job.summary.complete === false ? '. More pages remain; run sync again to continue.' : '.'}{last.job.safeError ? ` Error: ${last.job.safeError}` : ''}</div> : null}
      <Gate load={load} empty={d => (d.items.length === 0 ? <Empty title="No sources connected">{app.can('admin') ? 'Connect a Jira project or Confluence space to bring in real work and pages.' : 'A workspace admin needs to connect a source.'}</Empty> : null)}>
        {d => (
          <table>
            <thead><tr><th>Source</th><th>Health</th><th>Last successful sync</th><th>Items</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>
              {d.items.map(s => (
                <tr key={s.id}>
                  <td><strong>{s.provider === 'jira' ? 'Jira' : 'Confluence'} {s.containerKey}</strong><br /><span className="muted">{s.displayName}</span></td>
                  <td><Pill kind={s.health === 'ok' ? 'ok' : s.health === 'never_synced' ? '' : 'bad'}>{{ ok: 'Healthy', never_synced: 'Never synced', degraded: 'Degraded', access_lost: 'Access lost' }[s.health]}</Pill>{s.lastErrorCode ? <><br /><span className="muted">{s.lastErrorCode}</span></> : null}</td>
                  <td>{formatDate(s.lastSuccessfulSyncAt)}</td>
                  <td>{s.itemCount}</td>
                  <td className="row">
                    {app.can('contribute') ? <Button busy={sync.busy} onClick={() => void sync.run(async () => { setLast(await call<SyncResult>('source.sync', { workspaceId: app.workspace.id, sourceId: s.id, idempotencyKey: newKey() })); load.reload(); })}>Sync now</Button> : null}
                    {app.can('admin') ? <Disconnect app={app} source={s} onDone={load.reload} /> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Gate>
      {adding ? <ConnectDialog app={app} onClose={() => setAdding(false)} onDone={() => { setAdding(false); load.reload(); }} /> : null}
    </section>
  );
}

function Disconnect({ app, source, onDone }: { app: AppCtx; source: SourceConnection; onDone: () => void }): ReactNode {
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState('');
  const act = useAction();
  return (
    <>
      <Button onClick={() => setOpen(true)}>Disconnect</Button>
      {open ? (
        <Dialog title={`Disconnect ${source.containerKey}`} onClose={() => setOpen(false)}>
          <p>Cached work items are removed. Evidence linked to this source is kept but marked <strong>access lost</strong>, and its cached excerpt is hidden.</p>
          <Field label="Reason (recorded in audit)"><input value={why} onChange={e => setWhy(e.target.value)} minLength={8} maxLength={1000} required /></Field>
          {act.error ? <ErrorBox error={act.error} /> : null}
          <div className="actions"><Button onClick={() => setOpen(false)}>Cancel</Button><Button kind="danger" busy={act.busy} disabled={why.trim().length < 8} onClick={() => void act.run(async () => { await call('source.disconnect', { workspaceId: app.workspace.id, sourceId: source.id, rationale: why }); setOpen(false); onDone(); })}>Disconnect source</Button></div>
        </Dialog>
      ) : null}
    </>
  );
}

function ConnectDialog({ app, onClose, onDone }: { app: AppCtx; onClose: () => void; onDone: () => void }): ReactNode {
  const [provider, setProvider] = useState<'jira' | 'confluence'>('jira');
  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState('');
  const results = useLoad(() => call<{ items: { id: string; key: string; name: string }[]; nextCursor: string | null }>('source.search', { workspaceId: app.workspace.id, provider, query: submitted }), [provider, submitted]);
  const act = useAction();
  return (
    <Dialog title="Connect a source" onClose={onClose} wide>
      <p className="muted">Results are limited to what you can currently see in Jira or Confluence.</p>
      <div className="row">
        <Field label="Product"><select value={provider} onChange={e => setProvider(e.target.value as 'jira' | 'confluence')}><option value="jira">Jira project</option><option value="confluence">Confluence space</option></select></Field>
        <Field label="Search"><input value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); setSubmitted(query); } }} /></Field>
        <Button onClick={() => setSubmitted(query)}>Search</Button>
      </div>
      {act.error ? <ErrorBox error={act.error} /> : null}
      <Gate load={results} empty={d => (d.items.length === 0 ? <Empty title="Nothing found">No visible {provider === 'jira' ? 'projects' : 'spaces'} match. Check your permissions in Atlassian.</Empty> : null)}>
        {d => (
          <ul className="list">
            {d.items.map(r => (
              <li key={r.id} className="row between">
                <span><strong>{r.key}</strong> {r.name}</span>
                <Button kind="primary" busy={act.busy} onClick={() => void act.run(async () => { await call('source.connect', { workspaceId: app.workspace.id, provider, containerKey: r.key }); onDone(); })}>Connect</Button>
              </li>
            ))}
          </ul>
        )}
      </Gate>
    </Dialog>
  );
}

function Members({ app }: { app: AppCtx }): ReactNode {
  const ws = useLoad(() => call<Workspace>('workspace.get', { workspaceId: app.workspace.id }), [app.workspace.id]);
  const act = useAction();
  const [account, setAccount] = useState('');
  const [role, setRole] = useState<Role>('contributor');
  return (
    <section className="card" aria-labelledby="m-h">
      <h2 id="m-h">Members and roles <HelpTip topic="roles" /></h2>
      <p className="muted">Roles are enforced on the server for every action. Add members by Atlassian account ID.</p>
      {act.error ? <ErrorBox error={act.error} /> : null}
      <Gate load={ws}>
        {w => (
          <>
            <table>
              <thead><tr><th>Account</th><th>Role</th><th>Can do</th><th><span className="sr">Actions</span></th></tr></thead>
              <tbody>
                {w.members.map(m => (
                  <tr key={m.accountId}>
                    <td>{m.accountId}</td>
                    <td>{app.can('admin') ? (
                      <select aria-label={`Role for ${m.accountId}`} value={m.role} onChange={e => void act.run(async () => { await call('workspace.setMember', { workspaceId: w.id, expectedVersion: w.version, accountId: m.accountId, role: e.target.value }); ws.reload(); app.reloadWorkspace(); })}>
                        {ROLES.map(r => <option key={r}>{r}</option>)}
                      </select>) : m.role}</td>
                    <td className="muted">{ROLE_HELP[m.role]}</td>
                    <td>{app.can('admin') ? <Button onClick={() => void act.run(async () => { await call('workspace.setMember', { workspaceId: w.id, expectedVersion: w.version, accountId: m.accountId, role: null }); ws.reload(); })}>Remove</Button> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {app.can('admin') ? (
              <form className="row" onSubmit={e => { e.preventDefault(); void act.run(async () => { await call('workspace.setMember', { workspaceId: w.id, expectedVersion: w.version, accountId: account.trim(), role }); setAccount(''); ws.reload(); }); }}>
                <Field label="Atlassian account ID"><input value={account} onChange={e => setAccount(e.target.value)} required minLength={3} /></Field>
                <Field label="Role"><select value={role} onChange={e => setRole(e.target.value as Role)}>{ROLES.map(r => <option key={r}>{r}</option>)}</select></Field>
                <Button type="submit" kind="primary" busy={act.busy}>Add member</Button>
              </form>
            ) : null}
          </>
        )}
      </Gate>
    </section>
  );
}

