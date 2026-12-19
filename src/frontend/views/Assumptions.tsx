import { HelpTip } from '../help';
import { RovoButton } from '../components/RovoButton';
import { useState, type ReactNode } from 'react';
import { call, formatDate, newKey, safeHref } from '../api';
import type { AppCtx, Assumption, AssessmentSnapshot, DiscoveryResult, EvidenceView } from '../types';
import { Button, Dialog, Empty, ErrorBox, Field, freshnessLabel, Gate, lifecycleLabel, LoadMore, Loading, Pill, polarityLabel, reviewLabel, useAction, useLoad, usePaged } from '../ui';

const DEPARTMENTS = ['PMO', 'Transformation', 'Procurement', 'Finance', 'IT', 'Compliance', 'Operations'];
const LIFECYCLES = ['candidate', 'active', 'challenged', 'invalidated', 'reinstated', 'retired'];

export function AssumptionsView({ app }: { app: AppCtx }): ReactNode {
  const [lifecycle, setLifecycle] = useState(app.focus.lifecycle ?? '');
  const [department, setDepartment] = useState('');
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const filters = { workspaceId: app.workspace.id, ...(lifecycle ? { lifecycle } : {}), ...(department ? { department } : {}), ...(term ? { search: term } : {}) };
  const list = usePaged<Assumption>('assumption.list', filters, []);
  const discovery = useAction();
  const [found, setFound] = useState<DiscoveryResult | null>(null);

  return (
    <>
      <section className="card">
        <div className="row between wrap">
          <form className="row wrap" role="search" onSubmit={e => { e.preventDefault(); setTerm(search.trim()); }}>
            <Field label="Search"><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Title or statement" /></Field>
            <Field label="Lifecycle"><select value={lifecycle} onChange={e => setLifecycle(e.target.value)}><option value="">All</option>{LIFECYCLES.map(l => <option key={l} value={l}>{lifecycleLabel[l]}</option>)}</select></Field>
            <Field label="Department"><select value={department} onChange={e => setDepartment(e.target.value)}><option value="">All</option>{DEPARTMENTS.map(d => <option key={d}>{d}</option>)}</select></Field>
            <Button type="submit">Apply</Button>
          </form>
          <div className="row">
            <HelpTip topic="discovery" />{app.can('contribute') ? <Button busy={discovery.busy} onClick={() => void discovery.run(async () => { setFound(await call<DiscoveryResult>('discovery.start', { workspaceId: app.workspace.id, idempotencyKey: newKey() })); list.reload(); })}>Run discovery</Button> : null}
            {app.can('contribute') ? <Button kind="primary" onClick={() => setCreating(true)}>New assumption</Button> : null}<RovoButton compact prompt={"I need to record assumptions for "+app.workspace.name+". What should I think about?"} />
          </div>
        </div>
        {discovery.error ? <ErrorBox error={discovery.error} /> : null}
        {found ? (
          <div className="notice ok" role="status">
            Discovery read {found.counts.itemsRead} item(s){found.counts.inaccessible ? `, skipped ${found.counts.inaccessible} you cannot access` : ''}. Created {found.counts.assumptionCandidates} candidate assumption(s) and {found.counts.evidenceCandidates} unreviewed evidence item(s); {found.counts.duplicates} duplicate(s) ignored
            {found.counts.flaggedInjection ? `; ${found.counts.flaggedInjection} flagged for instruction-like text` : ''}. Nothing is active or verified until a reviewer accepts it.
          </div>
        ) : null}
      </section>

      <section className="card" aria-label="Assumption register">
        {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : list.loading ? <Loading label="Loading assumptions" /> : list.items.length === 0 ? (
          <Empty title={lifecycle || department || term ? 'No assumptions match these filters' : 'No assumptions recorded'}>
            {lifecycle || department || term ? 'Clear filters to see everything in this workspace.' : app.can('contribute') ? 'Record a testable assumption, or connect sources and run discovery to get candidates to review.' : 'A contributor needs to record the first assumption.'}
          </Empty>
        ) : (
          <>
            <table>
              <thead><tr><th>Assumption</th><th>Department</th><th>Lifecycle <HelpTip topic="lifecycle" /></th><th>Updated</th><th>Review</th></tr></thead>
              <tbody>
                {list.items.map(a => (
                  <tr key={a.id}>
                    <td><button type="button" className="link" onClick={() => setOpenId(a.id)}>{a.title}</button><br /><span className="muted clamp">{a.statement}</span></td>
                    <td>{a.department}</td>
                    <td><Pill kind={a.lifecycleState}>{lifecycleLabel[a.lifecycleState]}</Pill></td>
                    <td>{formatDate(a.updatedAt)}</td>
                    <td>{a.reviewRequired ? <Pill kind="warn">Review required</Pill> : <span className="muted">None</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <LoadMore hasMore={list.hasMore} loading={list.loadingMore} onClick={() => void list.loadMore()} />
          </>
        )}
      </section>
      {creating ? <CreateDialog app={app} onClose={() => setCreating(false)} onDone={() => { setCreating(false); list.reload(); }} /> : null}
      {openId ? <DetailDialog app={app} id={openId} onClose={() => { setOpenId(null); list.reload(); }} /> : null}
    </>
  );
}

function CreateDialog({ app, onClose, onDone }: { app: AppCtx; onClose: () => void; onDone: () => void }): ReactNode {
  const act = useAction();
  const [f, setF] = useState({ title: '', statement: '', rationale: '', department: 'PMO', ownerRef: '', reviewDueAt: '', accept: false });
  const set = (k: keyof typeof f, v: string | boolean): void => setF(p => ({ ...p, [k]: v }));
  return (
    <Dialog title="New assumption" onClose={onClose} wide>
      <form onSubmit={e => { e.preventDefault(); void act.run(async () => { await call('assumption.create', { workspaceId: app.workspace.id, title: f.title, statement: f.statement, rationale: f.rationale, department: f.department, ownerRef: f.ownerRef, ...(f.reviewDueAt ? { reviewDueAt: new Date(f.reviewDueAt).toISOString() } : {}), accept: f.accept }); onDone(); }); }}>
        <Field label="Title" hint="8 to 160 characters"><input value={f.title} onChange={e => set('title', e.target.value)} minLength={8} maxLength={160} required /></Field>
        <Field label="Testable statement" hint="Example: The integration partner will deliver the migration API by 10 December."><textarea value={f.statement} onChange={e => set('statement', e.target.value)} minLength={12} maxLength={4000} rows={3} required /></Field>
        <Field label="Rationale (optional)"><textarea value={f.rationale} onChange={e => set('rationale', e.target.value)} maxLength={4000} rows={2} /></Field>
        <div className="row wrap">
          <Field label="Department"><select value={f.department} onChange={e => set('department', e.target.value)}>{DEPARTMENTS.map(d => <option key={d}>{d}</option>)}</select></Field>
          <Field label="Owner account ID (optional)"><input value={f.ownerRef} onChange={e => set('ownerRef', e.target.value)} maxLength={128} /></Field>
          <Field label="Review due (optional)"><input type="date" value={f.reviewDueAt} onChange={e => set('reviewDueAt', e.target.value)} /></Field>
        </div>
        {app.can('review') ? <label className="check"><input type="checkbox" checked={f.accept} onChange={e => set('accept', e.target.checked)} /> Accept as active now (reviewer decision). Otherwise it is saved as a candidate.</label> : <p className="muted">It will be saved as a candidate until a reviewer accepts it.</p>}
        {act.error ? <ErrorBox error={act.error} /> : null}
        <div className="actions"><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={act.busy}>Save assumption</Button></div>
      </form>
    </Dialog>
  );
}

function DetailDialog({ app, id, onClose }: { app: AppCtx; id: string; onClose: () => void }): ReactNode {
  const detail = useLoad(() => call<{ assumption: Assumption; assessment: AssessmentSnapshot; evidenceCount: number }>('assumption.get', { workspaceId: app.workspace.id, assumptionId: id }), [id]);
  const evidence = usePaged<EvidenceView>('evidence.list', { workspaceId: app.workspace.id, assumptionId: id }, []);
  const refresh = (): void => { detail.reload(); evidence.reload(); };
  return (
    <Dialog title="Assumption detail" onClose={onClose} wide>
      <Gate load={detail}>
        {({ assumption: a, assessment }) => (
          <>
            <h3>{a.title}</h3>
            <p>{a.statement}</p>
            <dl className="facts">
              <div><dt>Lifecycle</dt><dd><Pill kind={a.lifecycleState}>{lifecycleLabel[a.lifecycleState]}</Pill></dd></div>
              <div><dt>Department</dt><dd>{a.department}</dd></div>
              <div><dt>Owner</dt><dd>{a.ownerRef || 'Not set'}</dd></div>
              <div><dt>Origin</dt><dd>{a.origin}</dd></div>
              <div><dt>Version</dt><dd>{a.version}</dd></div>
              <div><dt>Review due</dt><dd>{a.reviewDueAt ? formatDate(a.reviewDueAt) : 'Not set'}</dd></div>
            </dl>
            {a.reviewRequired ? <div className="notice" role="note"><div><strong>Review required.</strong> {a.reviewReason}</div></div> : null}
            <h4>Deterministic assessment: {assessment.state.replace('_', ' ')} <HelpTip topic="lifecycle" /></h4>
            <ul>{assessment.reasons.map(r => <li key={r}>{r}</li>)}</ul>
            <p className="muted">Verified support {assessment.counts.verifiedSupport}, verified contradiction {assessment.counts.verifiedContradiction}, stale or inaccessible {assessment.counts.staleVerified}, unreviewed {assessment.counts.unreviewed}, excluded {assessment.counts.excluded}. Staleness does not mean the assumption is false.</p>
            {a.sourceRefs.length ? <p className="muted">Discovered from: {a.sourceRefs.map(s => `${s.provider} ${s.objectId} (${s.excerptLocator ?? 'no locator'})`).join(', ')}</p> : null}
            {app.can('contribute') && a.lifecycleState !== 'retired' ? <EditAssumption app={app} a={a} onDone={refresh} /> : null}
            <Lifecycle app={app} a={a} onDone={refresh} />
            <h4>Evidence <HelpTip topic="freshness" /></h4>
            {evidence.error ? <ErrorBox error={evidence.error} onRetry={evidence.reload} /> : evidence.loading ? <Loading /> : evidence.items.length === 0 ? <Empty title="No evidence yet">Add evidence below. It stays unreviewed and does not affect the assessment until a reviewer verifies it.</Empty> : (
              <ul className="list">{evidence.items.map(e => <li key={e.id}><EvidenceCard e={e} /></li>)}</ul>
            )}
            {app.can('contribute') && a.lifecycleState !== 'retired' ? <AddEvidence app={app} assumptionId={a.id} onDone={refresh} /> : null}
            <h4>Lifecycle history</h4>
            {a.lifecycleHistory.length === 0 ? <p className="muted">No transitions recorded.</p> : (
              <table><thead><tr><th>When</th><th>Change</th><th>Who</th><th>Rationale</th></tr></thead>
                <tbody>{[...a.lifecycleHistory].reverse().map(h => <tr key={`${h.version}`}><td>{formatDate(h.at)}</td><td>{h.from} to {h.to}{h.automated ? ' (automatic)' : ''}</td><td>{h.actor}</td><td>{h.rationale}</td></tr>)}</tbody></table>
            )}
          </>
        )}
      </Gate>
    </Dialog>
  );
}

export function EvidenceCard({ e }: { e: EvidenceView }): ReactNode {
  const href = safeHref(e.sourceRef.canonicalUrl);
  return (
    <div className="evidence">
      <div className="row wrap">
        <strong>{e.title ?? 'Source content withheld'}</strong>
        <Pill kind={e.polarity}>{polarityLabel[e.polarity]}</Pill>
        <Pill kind={e.reviewState}>{reviewLabel[e.reviewState]}</Pill>
        <Pill kind={e.freshnessState === 'current' ? 'ok' : e.freshnessState === 'unknown' ? '' : 'warn'}>{freshnessLabel[e.freshnessState]}</Pill>
        {e.suspectedInjection ? <Pill kind="bad">Contains instruction-like text</Pill> : null}
      </div>
      {e.contentWithheldReason ? <p className="withheld" role="note">{e.contentWithheldReason}</p> : <blockquote>{e.excerpt}</blockquote>}
      <p className="muted">
        Source: {e.sourceRef.provider}{e.sourceRef.provider === 'jira' || e.sourceRef.provider === 'confluence' ? ` ${e.sourceRef.objectId}` : ''}
        {e.sourceVersion ? `, version ${e.sourceVersion}` : ''}{e.sourceRef.excerptLocator ? `, ${e.sourceRef.excerptLocator}` : ''}. Captured {formatDate(e.capturedAt)} by {e.capturedBy} ({e.extractionMethod}).
        {href ? <> <a href={href} target="_blank" rel="noopener noreferrer">Open source</a></> : null}
      </p>
      {e.changeDetectedAt ? <p className="muted">Source changed since capture ({formatDate(e.changeDetectedAt)}). Re-check before relying on this item.</p> : null}
      {e.reviewRationale ? <p className="muted">Reviewer {e.reviewerRef}: {e.reviewRationale}</p> : null}
    </div>
  );
}

function AddEvidence({ app, assumptionId, onDone }: { app: AppCtx; assumptionId: string; onDone: () => void }): ReactNode {
  const act = useAction();
  const [f, setF] = useState({ title: '', excerpt: '', polarity: 'supports', provider: 'manual', objectId: '', sourceUrl: '' });
  const set = (k: keyof typeof f, v: string): void => setF(p => ({ ...p, [k]: v }));
  return (
    <form className="subform" onSubmit={e => { e.preventDefault(); void act.run(async () => { await call('evidence.create', { workspaceId: app.workspace.id, assumptionId, title: f.title, excerpt: f.excerpt, polarity: f.polarity, provider: f.provider, ...(f.provider !== 'manual' ? { objectId: f.objectId } : f.sourceUrl ? { sourceUrl: f.sourceUrl } : {}) }); setF({ title: '', excerpt: '', polarity: 'supports', provider: 'manual', objectId: '', sourceUrl: '' }); onDone(); }); }}>
      <h4>Add evidence</h4>
      <div className="row wrap">
        <Field label="Source type"><select value={f.provider} onChange={e => set('provider', e.target.value)}><option value="manual">Manual note</option><option value="jira">Jira issue</option><option value="confluence">Confluence page</option></select></Field>
        {f.provider === 'jira' ? <Field label="Issue key" hint="Read as you; you must be able to see it"><input value={f.objectId} onChange={e => set('objectId', e.target.value.toUpperCase())} pattern="[A-Z][A-Z0-9_]+-[0-9]+" required /></Field> : null}
        {f.provider === 'confluence' ? <Field label="Page ID" hint="Numeric ID from the page URL"><input value={f.objectId} onChange={e => set('objectId', e.target.value)} pattern="[0-9]+" required /></Field> : null}
        {f.provider === 'manual' ? <Field label="Source URL (optional)"><input type="url" value={f.sourceUrl} onChange={e => set('sourceUrl', e.target.value)} placeholder="https://" /></Field> : null}
        <Field label="Relationship to assumption"><select value={f.polarity} onChange={e => set('polarity', e.target.value)}>{['supports', 'contradicts', 'contextual', 'unknown'].map(p => <option key={p} value={p}>{polarityLabel[p]}</option>)}</select></Field>
      </div>
      <Field label="Title"><input value={f.title} onChange={e => set('title', e.target.value)} minLength={4} maxLength={160} required /></Field>
      <Field label="Excerpt" hint="Quote only the relevant, bounded text (up to 1,200 characters)"><textarea value={f.excerpt} onChange={e => set('excerpt', e.target.value)} minLength={8} maxLength={1200} rows={3} required /></Field>
      {act.error ? <ErrorBox error={act.error} /> : null}
      <Button type="submit" busy={act.busy}>Add as unreviewed evidence</Button>
    </form>
  );
}

function Lifecycle({ app, a, onDone }: { app: AppCtx; a: Assumption; onDone: () => void }): ReactNode {
  const act = useAction();
  const [target, setTarget] = useState('');
  const [why, setWhy] = useState('');
  const [confirm, setConfirm] = useState(false);
  const NEXT: Record<string, string[]> = { candidate: ['active', 'retired'], active: ['challenged', 'invalidated', 'retired'], challenged: ['active', 'invalidated', 'retired'], invalidated: ['reinstated', 'retired'], reinstated: ['active', 'challenged', 'retired'], retired: [] };
  const options = NEXT[a.lifecycleState] ?? [];
  if (!app.can('review')) return <p className="muted">Lifecycle decisions need the reviewer role.</p>;
  if (options.length === 0) return <p className="muted">Retired assumptions stay auditable and cannot change state.</p>;
  return (
    <section className="subform">
      <h4>Lifecycle decision</h4>
      <p className="muted">Invalidation and reinstatement are always human decisions. Contradicting evidence moves an active assumption to challenged automatically, never to invalidated.</p>
      <div className="row wrap">
        <Field label="Move to"><select value={target} onChange={e => setTarget(e.target.value)}><option value="">Choose…</option>{options.map(o => <option key={o} value={o}>{lifecycleLabel[o]}</option>)}</select></Field>
        <Field label="Rationale (required)"><input value={why} onChange={e => setWhy(e.target.value)} minLength={8} maxLength={1000} /></Field>
        <Button disabled={!target || why.trim().length < 8} onClick={() => setConfirm(true)}>Review decision</Button>
      </div>
      {act.error ? <ErrorBox error={act.error} /> : null}
      {confirm ? (
        <Dialog title="Confirm lifecycle decision" onClose={() => setConfirm(false)}>
          <p>Change <strong>{a.title}</strong> from <strong>{lifecycleLabel[a.lifecycleState]}</strong> to <strong>{lifecycleLabel[target]}</strong>?</p>
          <p className="muted">Rationale: {why}</p>
          <div className="actions"><Button onClick={() => setConfirm(false)}>Cancel</Button><Button kind="primary" busy={act.busy} onClick={() => void act.run(async () => { await call('assumption.transition', { workspaceId: app.workspace.id, assumptionId: a.id, expectedVersion: a.version, to: target, rationale: why }); setConfirm(false); setTarget(''); setWhy(''); onDone(); })}>Confirm</Button></div>
        </Dialog>
      ) : null}
      {a.lifecycleState === 'candidate' ? <CandidateTools app={app} a={a} onDone={onDone} /> : null}
    </section>
  );
}

function EditAssumption({ app, a, onDone }: { app: AppCtx; a: Assumption; onDone: () => void }): ReactNode {
  const [open, setOpen] = useState(false);
  const act = useAction();
  const [f, setF] = useState({ title: a.title, statement: a.statement, rationale: a.rationale, department: a.department, ownerRef: a.ownerRef });
  const set = (k: keyof typeof f, v: string): void => setF(p => ({ ...p, [k]: v }));
  return (
    <>
      <Button onClick={() => setOpen(true)}>Edit assumption</Button>
      {open ? (
        <Dialog title="Edit assumption" onClose={() => setOpen(false)} wide>
          <form onSubmit={e => { e.preventDefault(); void act.run(async () => { await call('assumption.update', { workspaceId: app.workspace.id, assumptionId: a.id, expectedVersion: a.version, ...f }); setOpen(false); onDone(); }); }}>
            <Field label="Title"><input value={f.title} onChange={e => set('title', e.target.value)} minLength={8} maxLength={160} required /></Field>
            <Field label="Statement"><textarea value={f.statement} onChange={e => set('statement', e.target.value)} minLength={12} maxLength={4000} rows={3} required /></Field>
            <Field label="Rationale"><textarea value={f.rationale} onChange={e => set('rationale', e.target.value)} maxLength={4000} rows={2} /></Field>
            <div className="row wrap">
              <Field label="Department"><select value={f.department} onChange={e => set('department', e.target.value)}>{DEPARTMENTS.map(d => <option key={d}>{d}</option>)}</select></Field>
              <Field label="Owner account ID"><input value={f.ownerRef} onChange={e => set('ownerRef', e.target.value)} maxLength={128} /></Field>
            </div>
            <p className="muted">Editing the statement does not change the lifecycle or re-verify evidence. Each edit is audited with its version.</p>
            {act.error ? <ErrorBox error={act.error} /> : null}
            <div className="actions"><Button onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" kind="primary" busy={act.busy}>Save changes</Button></div>
          </form>
        </Dialog>
      ) : null}
    </>
  );
}

function CandidateTools({ app, a, onDone }: { app: AppCtx; a: Assumption; onDone: () => void }): ReactNode {
  const act = useAction();
  const [why, setWhy] = useState('');
  const [mergeId, setMergeId] = useState('');
  const targets = useLoad(() => call<{ items: Assumption[] }>('assumption.list', { workspaceId: app.workspace.id, limit: 100 }), [a.id]);
  const mergeable = targets.data?.items.filter(t => t.lifecycleState !== 'candidate' && t.lifecycleState !== 'retired') ?? [];
  return (
    <div className="subform">
      <h4>Candidate review</h4>
      <Field label="Rationale (required)"><input value={why} onChange={e => setWhy(e.target.value)} minLength={8} maxLength={1000} /></Field>
      <div className="row wrap">
        <Button kind="primary" busy={act.busy} disabled={why.trim().length < 8} onClick={() => void act.run(async () => { await call('candidate.decide', { workspaceId: app.workspace.id, assumptionId: a.id, expectedVersion: a.version, decision: 'accept', rationale: why }); onDone(); })}>Accept as active</Button>
        <Button busy={act.busy} disabled={why.trim().length < 8} onClick={() => void act.run(async () => { await call('candidate.decide', { workspaceId: app.workspace.id, assumptionId: a.id, expectedVersion: a.version, decision: 'dismiss', rationale: why }); onDone(); })}>Dismiss</Button>
        <Field label="Merge into"><select value={mergeId} onChange={e => setMergeId(e.target.value)}><option value="">Choose assumption…</option>{mergeable.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</select></Field>
        <Button busy={act.busy} disabled={why.trim().length < 8 || !mergeId} onClick={() => void act.run(async () => { await call('candidate.merge', { workspaceId: app.workspace.id, candidateId: a.id, targetAssumptionId: mergeId, expectedVersion: a.version, rationale: why }); onDone(); })}>Merge</Button>
      </div>
    </div>
  );
}



