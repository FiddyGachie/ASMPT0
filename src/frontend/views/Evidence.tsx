import { useState, type ReactNode } from 'react';
import { call } from '../api';
import { HelpTip } from '../help';
import { RovoButton } from '../components/RovoButton';
import type { AppCtx, EvidenceDiffResult, EvidenceView as EvidenceViewType, ReviewResult } from '../types';
import { Button, Empty, ErrorBox, Field, Loading, LoadMore, useAction, usePaged } from '../ui';
import { EvidenceCard } from './Assumptions';

const FILTERS: { id: string; label: string; payload: Record<string, string> }[] = [
  { id: 'unreviewed', label: 'Awaiting review', payload: { reviewState: 'unreviewed' } },
  { id: 'stale', label: 'Stale', payload: { freshness: 'stale' } },
  { id: 'lost', label: 'Access lost', payload: { freshness: 'access_lost' } },
  { id: 'deleted', label: 'Source deleted', payload: { freshness: 'source_deleted' } },
  { id: 'verified', label: 'Verified', payload: { reviewState: 'verified' } },
  { id: 'all', label: 'All', payload: {} }
];

export function EvidenceView({ app }: { app: AppCtx }): ReactNode {
  const [filter, setFilter] = useState('unreviewed');
  const def = FILTERS.find(f => f.id === filter) ?? FILTERS[0]!;
  const list = usePaged<EvidenceViewType>('evidence.list', { workspaceId: app.workspace.id, ...def.payload }, []);
  return (
    <>
      <section className="card">
        <div className="tabs" role="tablist" aria-label="Evidence filters">
          {FILTERS.map(f => <button key={f.id} role="tab" type="button" aria-selected={filter === f.id} className={`tab ${filter === f.id ? 'active' : ''}`} onClick={() => setFilter(f.id)}>{f.label}</button>)}
        </div>
        <div className="row between"><p className="muted">Unreviewed evidence never changes an assumption's state. Freshness is about whether the source changed, not whether the evidence is true. <HelpTip topic="freshness" /></p><RovoButton compact prompt="I want to attach and review evidence for an assumption. Help me." /></div>
      </section>
      {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : list.loading ? <Loading label="Loading evidence" /> : list.items.length === 0 ? (
        <section className="card"><Empty title="No evidence in this view">{filter === 'unreviewed' ? 'Nothing is waiting for review. New manual or discovered evidence appears here first.' : 'No evidence matches this filter.'}</Empty></section>
      ) : (
        <>
          {list.items.map(e => <ReviewCard key={e.id} app={app} e={e} onDone={list.reload} />)}
          <LoadMore hasMore={list.hasMore} loading={list.loadingMore} onClick={() => void list.loadMore()} />
        </>
      )}
    </>
  );
}

function ReviewCard({ app, e, onDone }: { app: AppCtx; e: EvidenceViewType; onDone: () => void }): ReactNode {
  const act = useAction();
  const [why, setWhy] = useState('');
  const [result, setResult] = useState<ReviewResult | null>(null);
  const remote = e.sourceRef.provider === 'jira' || e.sourceRef.provider === 'confluence';
  const [diff, setDiff] = useState<EvidenceDiffResult | null>(null);
  const review = (reviewState: 'verified' | 'rejected' | 'superseded'): void => {
    void act.run(async () => {
      setResult(await call<ReviewResult>('evidence.review', { workspaceId: app.workspace.id, evidenceId: e.id, expectedVersion: e.version, reviewState, rationale: why }));
      setWhy('');
    });
  };
  return (
    <section className="card">
      <EvidenceCard e={e} />
      {result ? (
        <div className="notice ok" role="status">
          Review saved. Assessment is now <strong>{result.assessment.state.replace('_', ' ')}</strong>.
          {result.autoChallenged ? ' The verified contradiction moved the assumption to Challenged. It was not invalidated; that needs a human decision.' : ''}
          <div className="row"><Button onClick={() => app.go('investigations', { assumptionId: e.assumptionId })}>Open investigations</Button><Button onClick={onDone}>Continue</Button></div>
        </div>
      ) : null}
      {remote && e.contentWithheldReason === null ? <div><Button busy={act.busy} onClick={() => void act.run(async () => setDiff(await call<EvidenceDiffResult>('evidence.diff', { workspaceId: app.workspace.id, evidenceId: e.id })))}>Show source diff</Button></div> : null}
      {diff ? <DiffPanel diff={diff} /> : null}
      {act.error ? <ErrorBox error={act.error} /> : null}
      {!result && (e.reviewState === 'unreviewed' || e.reviewState === 'verified') ? (
        app.can('review') ? (
          <div className="row wrap end">
            <Field label="Review rationale (required)"><input value={why} onChange={ev => setWhy(ev.target.value)} minLength={8} maxLength={1000} /></Field>
            <Button kind="primary" busy={act.busy} disabled={why.trim().length < 8 || e.reviewState === 'verified'} onClick={() => review('verified')}>Verify</Button>
            <Button busy={act.busy} disabled={why.trim().length < 8} onClick={() => review('rejected')}>Reject</Button>
            <Button busy={act.busy} disabled={why.trim().length < 8} onClick={() => review('superseded')}>Mark superseded</Button>
            {remote ? <Button busy={act.busy} onClick={() => void act.run(async () => { await call('evidence.recheck', { workspaceId: app.workspace.id, evidenceId: e.id }); onDone(); })}>Re-check source</Button> : null}
          </div>
        ) : <p className="muted">Reviewing evidence needs the reviewer role.</p>
      ) : null}
    </section>
  );
}

function DiffPanel({ diff }: { diff: EvidenceDiffResult }): ReactNode {
  if (diff.unavailable) {
    const why = { manual_source: 'Manual evidence has no source to compare.', inaccessible: 'You cannot access the source right now, so no comparison is shown.', source_unavailable: 'The source did not respond. Try again later.' }[diff.unavailable];
    return <div className="notice" role="status">{why}</div>;
  }
  const d = diff.diff;
  return (
    <div className="subform" role="region" aria-label="Source diff">
      <p><strong>Captured excerpt compared with the source now</strong></p>
      <p className="muted">Captured version {diff.capturedVersion ?? 'unknown'}, current version {diff.currentVersion ?? 'unknown'}. {diff.contentChanged ? 'The source content has changed since capture.' : 'The source content hash is unchanged.'}</p>
      {d?.excerptStillPresent ? <p>The captured excerpt still appears in the source.</p> : <p><strong>The captured excerpt no longer appears verbatim.</strong> Absence is not proof the evidence is wrong.</p>}
      {d && d.removed.length > 0 ? <><p className="muted">No longer in the source</p><ul>{d.removed.map(s => <li key={s}><del>{s}</del></li>)}</ul></> : null}
      {d && d.added.length > 0 ? <><p className="muted">Related text now in the source</p><ul>{d.added.map(s => <li key={s}><ins>{s}</ins></li>)}</ul></> : null}
      {d?.truncated ? <p className="muted">Showing the first items only.</p> : null}
    </div>
  );
}
