import { useState, type ReactNode } from 'react';
import { call, formatDate, newKey } from '../api';
import { HelpTip } from '../help';
import type { AppCtx, Assumption, EvidenceView, GoalExposureResult, ImpactPath, Investigation, InvestigationDetail } from '../types';
import { RovoButton } from '../components/RovoButton';
import { Button, Dialog, Empty, ErrorBox, Field, Gate, impactLabel, LoadMore, Loading, Pill, useAction, useLoad, usePaged } from '../ui';
import { EvidenceCard } from './Assumptions';

export function InvestigationsView({ app }: { app: AppCtx }): ReactNode {
  const [status, setStatus] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [starting, setStarting] = useState(Boolean(app.focus.assumptionId));
  const list = usePaged<Investigation>('investigation.list', { workspaceId: app.workspace.id, ...(status ? { status } : {}) }, []);
  const names = useLoad(async () => {
    const page = await call<{ items: Assumption[] }>('assumption.list', { workspaceId: app.workspace.id, limit: 100 });
    return Object.fromEntries(page.items.map(a => [a.id, a.title]));
  }, [app.workspace.id]);
  return (
    <>
      <section className="card row between wrap">
        <Field label="Status"><select value={status} onChange={e => setStatus(e.target.value)}><option value="">All</option>{['needs_review', 'reviewed', 'resolved', 'dismissed'].map(s => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}</select></Field>
{app.can('contribute') ? <Button kind="primary" onClick={() => setStarting(true)}>Start investigation</Button> : null}<RovoButton compact prompt="Walk me through the latest open investigation" />
      </section>
      <section className="card" aria-label="Investigations">
        {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : list.loading ? <Loading /> : list.items.length === 0 ? (
          <Empty title="No investigations">An investigation records the deterministic assessment and recorded dependency paths for one assumption. Start one from a challenged assumption. Or ask the programme assistant to start one for you.</Empty>
        ) : (
          <>
            <table>
              <thead><tr><th>Assumption</th><th>Trigger</th><th>Status</th><th>Paths</th><th>Created</th></tr></thead>
              <tbody>
                {list.items.map(i => (
                  <tr key={i.id}>
                    <td><button type="button" className="link" onClick={() => setOpenId(i.id)}>{names.data?.[i.assumptionId] ?? i.assumptionId}</button></td>
                    <td>{i.triggerType.replace('_', ' ')}</td>
                    <td><Pill kind={i.status}>{i.status.replace('_', ' ')}</Pill></td>
                    <td>{i.impactPaths.length}{i.truncation.truncated ? ' (truncated)' : ''}</td>
                    <td>{formatDate(i.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <LoadMore hasMore={list.hasMore} loading={list.loadingMore} onClick={() => void list.loadMore()} />
          </>
        )}
      </section>
      {starting ? <StartDialog app={app} initial={app.focus.assumptionId ?? ''} onClose={() => setStarting(false)} onDone={id => { setStarting(false); list.reload(); setOpenId(id); }} /> : null}
      {openId ? <DetailDialog app={app} id={openId} onClose={() => { setOpenId(null); list.reload(); }} /> : null}
    </>
  );
}

function StartDialog({ app, initial, onClose, onDone }: { app: AppCtx; initial: string; onClose: () => void; onDone: (id: string) => void }): ReactNode {
  const act = useAction();
  const [id, setId] = useState(initial);
  const options = useLoad(() => call<{ items: Assumption[] }>('assumption.list', { workspaceId: app.workspace.id, limit: 100 }), []);
  return (
    <Dialog title="Start investigation" onClose={onClose}>
      <p className="muted">The investigation snapshots the current assessment and traverses reviewed, recorded relationships. It does not use AI to calculate impact.</p>
      <Gate load={options}>
        {d => (
          <Field label="Assumption"><select value={id} onChange={e => setId(e.target.value)}><option value="">Choose…</option>{d.items.filter(a => a.lifecycleState !== 'candidate' && a.lifecycleState !== 'retired').map(a => <option key={a.id} value={a.id}>{a.title} ({a.lifecycleState})</option>)}</select></Field>
        )}
      </Gate>
      {act.error ? <ErrorBox error={act.error} /> : null}
      <div className="actions"><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={act.busy} disabled={!id} onClick={() => void act.run(async () => onDone((await call<{ investigation: Investigation }>('investigation.start', { workspaceId: app.workspace.id, assumptionId: id, idempotencyKey: newKey() })).investigation.id))}>Start</Button></div>
    </Dialog>
  );
}

function DetailDialog({ app, id, onClose }: { app: AppCtx; id: string; onClose: () => void }): ReactNode {
  const load = useLoad(() => call<InvestigationDetail>('investigation.get', { workspaceId: app.workspace.id, investigationId: id }), [id]);
  return (
    <Dialog title="Investigation" onClose={onClose} wide>
      <Gate load={load}>{d => <Body app={app} d={d} reload={load.reload} />}</Gate>
    </Dialog>
  );
}

function Body({ app, d, reload }: { app: AppCtx; d: InvestigationDetail; reload: () => void }): ReactNode {
  const inv = d.investigation;
  const evidence = usePaged<EvidenceView>('evidence.list', { workspaceId: app.workspace.id, assumptionId: inv.assumptionId }, []);
  const closed = inv.status === 'resolved' || inv.status === 'dismissed';
  const a = inv.assessmentSnapshot;
  const [propose, setPropose] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  return (
    <>
      <div className="row wrap"><Pill kind={inv.status}>{inv.status.replace('_', ' ')}</Pill><span className="muted">Graph {inv.graphVersion} · policy {inv.policyVersion} · created {formatDate(inv.createdAt)} · trigger {inv.triggerType.replace('_', ' ')}</span></div>
      <h3>Assessment at the time of investigation: {a.state.replace('_', ' ')}</h3>
      <ul>{a.reasons.map(r => <li key={r}>{r}</li>)}</ul>
      <div className="cols">
        <div><h4>Supporting evidence</h4>{evidence.items.filter(e => a.supportingEvidenceIds.includes(e.id)).map(e => <EvidenceCard key={e.id} e={e} />)}{a.supportingEvidenceIds.length === 0 ? <p className="muted">None verified.</p> : null}</div>
        <div><h4>Contradicting evidence</h4>{evidence.items.filter(e => a.contradictoryEvidenceIds.includes(e.id)).map(e => <EvidenceCard key={e.id} e={e} />)}{a.contradictoryEvidenceIds.length === 0 ? <p className="muted">None verified.</p> : null}</div>
      </div>
      <h3>Recorded dependency paths <HelpTip topic="paths" /></h3>
      <p className="muted legend"><Pill kind="ok">Confirmed recorded dependency</Pill> every relationship on the path was verified by a reviewer. <Pill kind="warn">Possible exposure</Pill> at least one relationship is inferred. Neither proves real-world causation.</p>
      {inv.truncation.truncated ? <div className="notice" role="note">Traversal stopped at a limit ({inv.truncation.reason}). Depth {inv.truncation.maxDepth}, nodes {inv.truncation.maxNodes}. Results may be incomplete.</div> : null}
      {inv.impactPaths.length === 0 ? <Empty title="No recorded dependency paths">Exposure is unknown, not absent. Record and review relationships in the Relationship Explorer.</Empty> : (
        <table>
          <caption className="sr">Impact paths for this investigation</caption>
          <thead><tr><th>Target</th><th>Class</th><th>Depth</th><th>Path (nodes and relationship IDs)</th><th>Decision</th></tr></thead>
          <tbody>{inv.impactPaths.map(p => <PathRow key={p.id} app={app} inv={inv} p={p} nodes={d.nodes} closed={closed} onDone={reload} />)}</tbody>
        </table>
      )}
      <h3>Unresolved questions</h3>
      {inv.unresolvedQuestions.length === 0 ? <p className="muted">None recorded.</p> : <ul>{inv.unresolvedQuestions.map(q => <li key={q}>{q}</li>)}</ul>}
      <h3>Suggested follow-up</h3>
      {inv.suggestedActions.length === 0 ? <p className="muted">No suggestions. You can still propose a follow-up manually.</p> : (
        <ul className="list">{inv.suggestedActions.map(s => <li key={s.id}><strong>{s.title}</strong><br /><span className="muted">{s.rationale}</span>{app.can('contribute') && !closed ? <div><Button onClick={() => setPropose(s.title)}>Preview as Jira issue</Button></div> : null}</li>)}</ul>
      )}
      {app.can('contribute') && !closed ? <Button onClick={() => setPropose('')}>Propose a Jira follow-up</Button> : null}
      {app.can('review') && !closed ? <Button onClick={() => setClosing(true)}>Close investigation</Button> : null}
      {inv.reviewerDecision ? <p className="muted">Closed as {inv.reviewerDecision.decision} by {inv.reviewerDecision.reviewer}: {inv.reviewerDecision.rationale}</p> : null}
      {propose !== null ? <ProposeDialog app={app} inv={inv} initialSummary={propose} onClose={() => setPropose(null)} /> : null}
      {closing ? <CloseDialog app={app} inv={inv} onClose={() => setClosing(false)} onDone={() => { setClosing(false); reload(); }} /> : null}
      <GoalExposurePanel app={app} inv={inv} />
    </>
  );
}

function PathRow({ app, inv, p, nodes, closed, onDone }: { app: AppCtx; inv: Investigation; p: ImpactPath; nodes: InvestigationDetail['nodes']; closed: boolean; onDone: () => void }): ReactNode {
  const act = useAction();
  const [why, setWhy] = useState('');
  const title = (id: string): string => nodes[id]?.title ?? `${id} (no longer available)`;
  const decide = (decision: 'confirmed' | 'dismissed'): void => void act.run(async () => { await call('investigation.reviewPath', { workspaceId: app.workspace.id, investigationId: inv.id, expectedVersion: inv.version, pathId: p.id, decision, rationale: why }); onDone(); });
  return (
    <tr>
      <td><strong>{title(p.targetNodeId)}</strong><br /><span className="muted">{p.targetNodeType.replace('_', ' ')}</span></td>
      <td><Pill kind={p.impactClass === 'confirmed_dependency' ? 'ok' : 'warn'}>{impactLabel[p.impactClass]}</Pill></td>
      <td>{p.depth === 1 ? 'Direct' : `Indirect (${p.depth})`}</td>
      <td>
        <ol className="path">{p.pathNodeIds.map(n => <li key={n}>{title(n)}</li>)}</ol>
        <details><summary>Edge explanation</summary><p>{p.explanation}</p><p className="muted">Relationships: {p.pathRelationshipIds.join(', ')}</p></details>
      </td>
      <td>
        {p.reviewerDecision ? <span>{p.reviewerDecision.decision} by {p.reviewerDecision.reviewer}<br /><span className="muted">{p.reviewerDecision.rationale}</span></span> : closed ? 'Not reviewed' : app.can('review') ? (
          <div className="stack"><input aria-label={`Rationale for path to ${title(p.targetNodeId)}`} placeholder="Rationale" value={why} onChange={e => setWhy(e.target.value)} />
            <div className="row"><Button disabled={why.trim().length < 8} busy={act.busy} onClick={() => decide('confirmed')}>Confirm</Button><Button disabled={why.trim().length < 8} busy={act.busy} onClick={() => decide('dismissed')}>Dismiss</Button></div>
            {act.error ? <span className="err">{act.error.message}</span> : null}</div>
        ) : <span className="muted">Needs reviewer</span>}
      </td>
    </tr>
  );
}

function ProposeDialog({ app, inv, initialSummary, onClose }: { app: AppCtx; inv: Investigation; initialSummary: string; onClose: () => void }): ReactNode {
  const act = useAction();
  const sources = useLoad(() => call<{ items: { id: string; provider: string; containerKey: string; displayName: string }[] }>('source.listStatus', { workspaceId: app.workspace.id }), []);
  const [project, setProject] = useState('');
  const [issueType, setIssueType] = useState('Task');
  const [summary, setSummary] = useState(initialSummary);
  const [description, setDescription] = useState(`Raised because assumption evidence changed. See ASMPT0 investigation ${inv.id}.`);
  const [done, setDone] = useState(false);
  const jira = sources.data?.items.filter(s => s.provider === 'jira') ?? [];
  return (
    <Dialog title="Propose Jira follow-up" onClose={onClose} wide>
      {done ? (
        <><div className="notice ok" role="status">Proposal recorded as awaiting approval. Nothing has been created in Jira.</div><div className="actions"><Button kind="primary" onClick={() => app.go('interventions')}>Go to Interventions</Button><Button onClick={onClose}>Close</Button></div></>
      ) : (
        <form onSubmit={e => { e.preventDefault(); void act.run(async () => { await call('intervention.propose', { workspaceId: app.workspace.id, investigationId: inv.id, projectKey: project, issueType, summary, description }); setDone(true); }); }}>
          <Gate load={sources}>
            {() => jira.length === 0 ? <div className="notice" role="alert">Connect a Jira project under Workspaces first. Follow-ups can only target connected projects.</div> : (
              <div className="row wrap">
                <Field label="Target Jira project"><select value={project} onChange={e => setProject(e.target.value)} required><option value="">Choose…</option>{jira.map(s => <option key={s.id} value={s.containerKey}>{s.containerKey} {s.displayName}</option>)}</select></Field>
                <Field label="Issue type"><input value={issueType} onChange={e => setIssueType(e.target.value)} maxLength={60} required /></Field>
              </div>
            )}
          </Gate>
          <Field label="Summary"><input value={summary} onChange={e => setSummary(e.target.value)} minLength={8} maxLength={255} required /></Field>
          <Field label="Description"><textarea value={description} onChange={e => setDescription(e.target.value)} minLength={8} maxLength={4000} rows={4} required /></Field>
          <p className="muted">This only records a proposal. You will see the exact payload and must approve it separately.</p>
          {act.error ? <ErrorBox error={act.error} /> : null}
          <div className="actions"><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={act.busy} disabled={!project}>Record proposal</Button></div>
        </form>
      )}
    </Dialog>
  );
}

function CloseDialog({ app, inv, onClose, onDone }: { app: AppCtx; inv: Investigation; onClose: () => void; onDone: () => void }): ReactNode {
  const act = useAction();
  const [why, setWhy] = useState('');
  const [decision, setDecision] = useState<'resolved' | 'dismissed'>('resolved');
  return (
    <Dialog title="Close investigation" onClose={onClose}>
      <Field label="Outcome"><select value={decision} onChange={e => setDecision(e.target.value as 'resolved' | 'dismissed')}><option value="resolved">Resolved (every path confirmed or dismissed)</option><option value="dismissed">Dismissed</option></select></Field>
      <Field label="Rationale (required)"><input value={why} onChange={e => setWhy(e.target.value)} minLength={8} maxLength={1000} /></Field>
      {act.error ? <ErrorBox error={act.error} /> : null}
      <div className="actions"><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={act.busy} disabled={why.trim().length < 8} onClick={() => void act.run(async () => { await call('investigation.close', { workspaceId: app.workspace.id, investigationId: inv.id, expectedVersion: inv.version, decision, rationale: why }); onDone(); })}>Close investigation</Button></div>
    </Dialog>
  );
}

function GoalExposurePanel({ app, inv }: { app: AppCtx; inv: Investigation }): ReactNode {
  const [result, setResult] = useState<GoalExposureResult | null>(null);
  const act = useAction();
  if (!app.features.teamworkGraph) return null;
  return (
    <section className="subform" aria-labelledby="ge-h">
      <h4 id="ge-h">Goals reached through exposed work <HelpTip topic="twg" /></h4>
      <p className="muted">Asks Teamwork Graph, as you, which goals are linked to the Jira work this investigation's paths reach. Read-only. Goal links are a Teamwork Graph fact, not reviewed in ASMPT0.</p>
      {result ? (
        <>
          <p className="muted">{result.workItemsChecked} work item(s) checked. {result.truncated ? 'Results are incomplete; too many items or goals to show all.' : ''}</p>
          {result.goals.length === 0 ? (
            <p className="muted">No linked goals found. {result.notes.filter(n => n.includes('scope')).join(' ')}</p>
          ) : (
            <table>
              <caption className="sr">Goals reached through this investigation</caption>
              <thead><tr><th>Goal</th><th>Strongest exposure class</th><th>Archived</th><th>Via work item(s)</th></tr></thead>
              <tbody>
                {result.goals.map(g => (
                  <tr key={g.goal.ari}>
                    <td>
                      {g.goal.url ? <a href={g.goal.url} target="_blank" rel="noopener noreferrer">{g.goal.name}</a> : g.goal.name}
                      {g.goal.key ? <> <span className="muted">({g.goal.key})</span></> : null}
                      {g.goal.typeName ? <><br /><span className="muted">{g.goal.typeName}</span></> : null}
                      {g.goal.dueDate ? <><br /><span className="muted">Due {g.goal.dueDate}</span></> : null}
                    </td>
                    <td><Pill kind={g.strongestClass === 'confirmed_dependency' ? 'ok' : 'warn'}>{g.strongestClass === 'confirmed_dependency' ? 'Confirmed recorded dependency' : 'Possible exposure'}</Pill></td>
                    <td>{g.goal.archived ? <Pill kind="bad">Archived</Pill> : <span className="muted">Active</span>}</td>
                    <td className="muted">{g.exposedWork.map(w => w.nodeId).join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {result.workItemsSkipped.length > 0 ? <p className="muted">{result.workItemsSkipped.length} work item(s) could not be checked: {[...new Set(result.workItemsSkipped.map(s => s.reason))].join(', ')}.</p> : null}
        </>
      ) : null}
      {act.error ? <ErrorBox error={act.error} /> : null}
      <Button busy={act.busy} onClick={() => void act.run(async () => setResult(await call<GoalExposureResult>('twg.goalExposure', { workspaceId: app.workspace.id, investigationId: inv.id })))}>{result ? 'Refresh goal exposure' : 'Show linked goals (Teamwork Graph)'}</Button>
    </section>
  );
}



