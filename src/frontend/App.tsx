import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { call } from './api';
import { Button, Dialog, Empty, ErrorBox, Field, Gate, useAction, useLoad } from './ui';
import { roleAllows, type AppCtx, type View, type WorkspaceWithRole } from './types';
import { OverviewView } from './views/Overview';
import { WorkspacesView } from './views/Workspaces';
import { AssumptionsView } from './views/Assumptions';
import { EvidenceView } from './views/Evidence';
import { InvestigationsView } from './views/Investigations';
import { ExplorerView } from './views/Explorer';
import { InterventionsView } from './views/Interventions';
import { AuditView } from './views/Audit';
import { SettingsView } from './views/Settings';
import { HelpView } from './views/Help';
import { HelpNavContext, HelpTip, VIEW_TOPIC } from './help';
import { RovoButton } from './components/RovoButton';

const NAV: { id: View; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'workspaces', label: 'Workspaces' },
  { id: 'assumptions', label: 'Assumptions' },
  { id: 'evidence', label: 'Evidence Review' },
  { id: 'investigations', label: 'Investigations' },
  { id: 'explorer', label: 'Relationship Explorer' },
  { id: 'interventions', label: 'Interventions' },
  { id: 'audit', label: 'Audit Trail' },
  { id: 'settings', label: 'Settings' },
  { id: 'help', label: 'Help guide' }
];

function BrandMark(): ReactNode {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z" />
        <path d="M12 12l8-4.5" />
        <path d="M12 12v9" />
        <path d="M12 12L4 7.5" />
      </svg>
    </span>
  );
}

function NavIcon({ id }: { id: View }): ReactNode {
  const paths: Record<View, ReactNode> = {
    overview: <><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>,
    workspaces: <><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" /></>,
    assumptions: <><path d="M9 11l3 3L22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></>,
    evidence: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /><path d="M9 15l2 2 4-4" /></>,
    investigations: <><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.35-4.35" /></>,
    explorer: <><circle cx="6" cy="6" r="2.5" /><circle cx="18" cy="6" r="2.5" /><circle cx="12" cy="18" r="2.5" /><path d="M8.3 7.3L10.7 15.6" /><path d="M15.7 7.3L13.3 15.6" /><path d="M8.5 6h7" /></>,
    interventions: <><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" /></>,
    audit: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></>,
    help: <><circle cx="12" cy="12" r="9" /><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" /><path d="M12 17h.01" /></>
  };
  return (
    <span className="nav-ico" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        {paths[id]}
      </svg>
    </span>
  );
}

const STORAGE_KEY = 'asmpt0.workspace';

export function App(): ReactNode {
  const list = useLoad(() => call<{ items: { id: string }[]; nextCursor: string | null }>('workspace.list', { limit: 100 }), []);
  const [selected, setSelected] = useState<string | null>(() => localStorage.getItem(STORAGE_KEY));
  const [view, setView] = useState<View>('overview');
  const [focus, setFocus] = useState<Record<string, string>>({});
  const [creating, setCreating] = useState(false);

  const ids = list.data?.items.map(w => w.id) ?? [];
  const activeId = selected && ids.includes(selected) ? selected : (ids[0] ?? null);

  useEffect(() => {
    if (activeId) localStorage.setItem(STORAGE_KEY, activeId);
  }, [activeId]);

  const go = useCallback((next: View, f: Record<string, string> = {}) => {
    setView(next);
    setFocus(f);
    window.scrollTo({ top: 0 });
  }, []);

  return (
    <HelpNavContext.Provider value={{ openGuide: anchor => go('help', { anchor }) }}>
      <div className="shell">
        <a className="skip" href="#main">Skip to content</a>
        <nav className="sidebar" aria-label="Primary">
          <div className="brand"><BrandMark /><div><strong>ASMPT0</strong><small>Assumption intelligence</small></div></div>
          <WorkspaceSwitcher ids={ids} active={activeId} onSelect={id => { setSelected(id); setFocus({}); }} onCreate={() => setCreating(true)} />
          <ul>
            {NAV.map(item => (
              <li key={item.id}>
                <button type="button" className={`nav ${view === item.id ? 'active' : ''}`} aria-current={view === item.id ? 'page' : undefined} onClick={() => go(item.id)}><NavIcon id={item.id} /><span>{item.label}</span></button>
              </li>
            ))}
          </ul>
          <div className="nav-rovo">
            <RovoButton
              label="Ask the programme assistant"
              prompt={activeId ? `Show me a summary of my current workspace` : 'What can you help me with in ASMPT0?'}
            />
          </div>
        </nav>
        <main id="main" className="main" tabIndex={-1}>
          {view === 'help' ? (
            <>
              <header className="page-head"><div><p className="eyebrow">ASMPT0</p><h1>Help guide</h1></div></header>
              <HelpView anchor={focus.anchor} />
            </>
          ) : (
            <Gate load={list}>
              {() =>
                activeId ? (
                  <WorkspaceScope key={activeId} id={activeId} view={view} focus={focus} go={go} onListChanged={list.reload} />
                ) : (
                  <Onboarding onCreated={id => { setSelected(id); list.reload(); }} />
                )
              }
            </Gate>
          )}
        </main>
        {creating ? <CreateWorkspaceDialog onClose={() => setCreating(false)} onCreated={id => { setCreating(false); setSelected(id); list.reload(); }} /> : null}
      </div>
    </HelpNavContext.Provider>
  );
}

function WorkspaceSwitcher({ ids, active, onSelect, onCreate }: { ids: string[]; active: string | null; onSelect: (id: string) => void; onCreate: () => void }): ReactNode {
  const names = useLoad(async () => {
    const out: Record<string, string> = {};
    await Promise.all(ids.map(async id => { out[id] = (await call<WorkspaceWithRole>('workspace.get', { workspaceId: id })).name; }));
    return out;
  }, [ids.join(',')]);
  return (
    <div className="switcher">
      <label htmlFor="ws-select">Workspace</label>
      <select id="ws-select" value={active ?? ''} onChange={e => onSelect(e.target.value)} disabled={ids.length === 0}>
        {ids.length === 0 ? <option value="">No workspaces</option> : null}
        {ids.map(id => <option key={id} value={id}>{names.data?.[id] ?? id}</option>)}
      </select>
      <button type="button" className="btn" onClick={onCreate}>New workspace</button>
    </div>
  );
}

function WorkspaceScope({ id, view, focus, go, onListChanged }: { id: string; view: View; focus: Record<string, string>; go: AppCtx['go']; onListChanged: () => void }): ReactNode {
  const ws = useLoad(() => call<WorkspaceWithRole>('workspace.get', { workspaceId: id }), [id]);
  const caps = useLoad(() => call<{ rovo: boolean; teamworkGraph: boolean; accountPresent: boolean }>('app.capabilities'), []);
  return (
    <Gate load={ws}>
      {workspace => {
        const ctx: AppCtx = {
          workspace,
          can: p => roleAllows(workspace.myRole, p),
          go,
          focus,
          features: { teamworkGraph: caps.data?.teamworkGraph ?? false },
          reloadWorkspace: () => { ws.reload(); onListChanged(); },
          accountId: null
        };
        return (
          <>
            {workspace.synthetic ? <div className="banner synthetic" role="note"><strong>SYNTHETIC DEMO DATA, NOT LIVE COMPANY DATA.</strong> This workspace is an isolated demonstration namespace.</div> : null}
            <header className="page-head">
              <div><p className="eyebrow">{workspace.name}</p><div className="row"><h1>{NAV.find(n => n.id === view)?.label}</h1><HelpTip topic={VIEW_TOPIC[view]} /></div></div>
              <p className="role-chip">Your role: <strong>{workspace.myRole}</strong></p>
            </header>
            {view === 'overview' && <OverviewView app={ctx} />}
            {view === 'workspaces' && <WorkspacesView app={ctx} />}
            {view === 'assumptions' && <AssumptionsView app={ctx} />}
            {view === 'evidence' && <EvidenceView app={ctx} />}
            {view === 'investigations' && <InvestigationsView app={ctx} />}
            {view === 'explorer' && <ExplorerView app={ctx} />}
            {view === 'interventions' && <InterventionsView app={ctx} />}
            {view === 'audit' && <AuditView app={ctx} />}
            {view === 'settings' && <SettingsView app={ctx} rovoEnabled={caps.data?.rovo ?? false} />}
          </>
        );
      }}
    </Gate>
  );
}

function Onboarding({ onCreated }: { onCreated: (id: string) => void }): ReactNode {
  const act = useAction();
  const [name, setName] = useState('');
  return (
    <section className="card narrow" aria-labelledby="onb">
      <div className="onb-head"><BrandMark /><h1 id="onb">Welcome to ASMPT0</h1></div>
      <p>ASMPT0 records the assumptions behind programme decisions, attaches reviewed evidence, and shows which recorded commitments and work may be exposed when that evidence changes.</p>
      <form onSubmit={e => { e.preventDefault(); void act.run(async () => onCreated((await call<{ id: string }>('workspace.create', { name })).id)); }}>
        <Field label="Create your first workspace" hint="A workspace is a programme or portfolio. You become its admin."><input value={name} onChange={e => setName(e.target.value)} minLength={3} maxLength={120} required /></Field>
        {act.error ? <ErrorBox error={act.error} /> : null}
        <Button type="submit" kind="primary" busy={act.busy}>Create workspace</Button>
      </form>
      <hr />
      <p className="muted">To explore without touching live data, install the isolated synthetic demo.</p>
      <Button busy={act.busy} onClick={() => void act.run(async () => { await call('demo.install'); onCreated('demo-ws-erp'); })}>Install synthetic demo</Button>
    </section>
  );
}

function CreateWorkspaceDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }): ReactNode {
  const act = useAction();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  return (
    <Dialog title="New workspace" onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); void act.run(async () => onCreated((await call<{ id: string }>('workspace.create', { name, description })).id)); }}>
        <Field label="Name"><input value={name} onChange={e => setName(e.target.value)} minLength={3} maxLength={120} required /></Field>
        <Field label="Description (optional)"><textarea value={description} onChange={e => setDescription(e.target.value)} maxLength={2000} rows={3} /></Field>
        {act.error ? <ErrorBox error={act.error} /> : null}
        <div className="actions"><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={act.busy}>Create</Button></div>
      </form>
    </Dialog>
  );
}

export { Empty };





