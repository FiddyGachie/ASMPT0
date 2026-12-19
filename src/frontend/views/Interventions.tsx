import { useState, type ReactNode } from 'react';
import { call, formatDate, safeHref } from '../api';
import { HelpTip } from '../help';
import type { AppCtx, Intervention } from '../types';
import { Button, Dialog, Empty, ErrorBox, Field, LoadMore, Loading, Pill, useAction, usePaged } from '../ui';

const STATUS_HELP: Record<string, string> = {
  awaiting_approval: 'Waiting for an approver. Nothing has been sent to Jira.',
  approved: 'Approved. Not executed yet.',
  executing: 'Request in progress. The outcome is not known yet.',
  succeeded: 'Jira confirmed the issue was created.',
  failed: 'Failed. Nothing is assumed to have been created unless a result is shown; check Jira before proposing again.',
  rejected: 'Rejected by an approver.',
  cancelled: 'Cancelled.'
};

export function InterventionsView({ app }: { app: AppCtx }): ReactNode {
  const [status, setStatus] = useState('');
  const list = usePaged<Intervention>('intervention.list', { workspaceId: app.workspace.id, ...(status ? { status } : {}) }, []);
  return (
    <>
      <section className="card">
        <Field label="Status"><select value={status} onChange={e => setStatus(e.target.value)}><option value="">All</option>{Object.keys(STATUS_HELP).map(s => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}</select></Field>
        <p className="muted">Every Jira action shows its exact payload, needs a person with the approver role, and re-checks your Jira permission at the moment it runs.</p>
      </section>
      {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : list.loading ? <Loading /> : list.items.length === 0 ? (
        <section className="card"><Empty title="No interventions">Propose a follow-up from an investigation. It will appear here with an exact preview.</Empty></section>
      ) : (
        <>{list.items.map(i => <Card key={i.id} app={app} i={i} onChange={list.reload} />)}<LoadMore hasMore={list.hasMore} loading={list.loadingMore} onClick={() => void list.loadMore()} /></>
      )}
    </>
  );
}

function Card({ app, i, onChange }: { app: AppCtx; i: Intervention; onChange: () => void }): ReactNode {
  const act = useAction();
  const [mode, setMode] = useState<null | 'approve' | 'reject' | 'cancel' | 'execute'>(null);
  const [why, setWhy] = useState('');
  const href = safeHref(i.resultUrl);
  const submit = (): void => void act.run(async () => {
    if (mode === 'execute') await call('intervention.execute', { workspaceId: app.workspace.id, interventionId: i.id, expectedVersion: i.version });
    else await call('intervention.decide', { workspaceId: app.workspace.id, interventionId: i.id, expectedVersion: i.version, decision: mode, rationale: why });
    setMode(null);
    setWhy('');
    onChange();
  });
  return (
    <section className="card" aria-label={`Intervention ${i.id}`}>
      <div className="row between wrap"><h2>Create Jira issue in {i.targetRef}</h2><Pill kind={i.status === 'succeeded' ? 'ok' : i.status === 'failed' || i.status === 'rejected' ? 'bad' : 'warn'}>{i.status.replace('_', ' ')}</Pill></div>
      <p className="muted">{STATUS_HELP[i.status]} Requested by {i.requestedBy} on {formatDate(i.createdAt)}.</p>
      <h3>Exact preview <HelpTip topic="interventions" /></h3>
      <pre className="preview" tabIndex={0} aria-label="Exact payload preview">{i.previewText}</pre>
      <p className="muted">Payload hash {i.payloadHash.slice(0, 16)}… binds approval to exactly this content.</p>
      {i.approvedBy ? <p className="muted">Approved by {i.approvedBy} on {formatDate(i.approvedAt)}{i.decisionRationale ? `: ${i.decisionRationale}` : ''}.</p> : i.decisionRationale ? <p className="muted">Decision: {i.decisionRationale}</p> : null}
      {i.status === 'succeeded' ? <p role="status"><strong>Created {i.resultRef}</strong>{href ? <> <a href={href} target="_blank" rel="noopener noreferrer">Open in Jira</a></> : null}. Executed by {i.executedBy} on {formatDate(i.executedAt)}.</p> : null}
      {i.status === 'failed' ? <div className="notice error" role="alert">Failed with {i.errorCode ?? 'an error'}. This is a final state. Attempts: {i.attempts}.</div> : null}
      {act.error && !mode ? <ErrorBox error={act.error} /> : null}
      <div className="row">
        {i.status === 'awaiting_approval' && app.can('approve') ? <><Button kind="primary" onClick={() => setMode('approve')}>Approve</Button><Button onClick={() => setMode('reject')}>Reject</Button></> : null}
        {i.status === 'approved' && app.can('approve') ? <Button kind="primary" onClick={() => setMode('execute')}>Execute in Jira</Button> : null}
        {(i.status === 'awaiting_approval' || i.status === 'approved') && app.can('contribute') ? <Button onClick={() => setMode('cancel')}>Cancel</Button> : null}
        {i.status === 'awaiting_approval' && !app.can('approve') ? <span className="muted">Approval needs the approver role.</span> : null}
      </div>
      {mode ? (
        <Dialog title={mode === 'execute' ? 'Execute in Jira' : `${mode[0]!.toUpperCase()}${mode.slice(1)} intervention`} onClose={() => setMode(null)} wide>
          <p>{mode === 'execute' ? 'This will create the Jira issue below, once. Your Jira permission is checked again now.' : 'You are deciding on exactly this content:'}</p>
          <pre className="preview">{i.previewText}</pre>
          {mode !== 'execute' ? <Field label="Rationale (required)"><input value={why} onChange={e => setWhy(e.target.value)} minLength={8} maxLength={1000} /></Field> : null}
          {act.error ? <ErrorBox error={act.error} /> : null}
          <div className="actions"><Button onClick={() => setMode(null)}>Back</Button><Button kind={mode === 'reject' || mode === 'cancel' ? 'danger' : 'primary'} busy={act.busy} disabled={mode !== 'execute' && why.trim().length < 8} onClick={submit}>{mode === 'execute' ? 'Create issue' : `Confirm ${mode}`}</Button></div>
        </Dialog>
      ) : null}
    </section>
  );
}
