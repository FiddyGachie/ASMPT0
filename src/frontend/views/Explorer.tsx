import { HelpTip } from '../help';
import { useState, type ReactNode } from 'react';
import { call, formatDate } from '../api';
import type { AppCtx, Assumption, GraphView, NodeSummary, Relationship, SuggestionResult } from '../types';
import { Button, Dialog, Empty, ErrorBox, Field, Gate, impactLabel, LoadMore, Loading, Pill, useAction, useLoad, usePaged } from '../ui';

const NODE_TYPES = ['assumption', 'decision', 'commitment', 'milestone', 'workstream_team', 'jira_issue', 'confluence_page', 'evidence'] as const;
const EDGE_TYPES = ['constrains', 'depends_on', 'commits_to', 'delivered_by', 'blocks', 'contributes_to', 'informs', 'owned_by', 'supported_by', 'contradicted_by', 'supersedes', 'references'];
const EDGE_HELP: Record<string, string> = {
  constrains: 'Assumption constrains work (impact edge)', depends_on: 'Dependency between milestones, decisions or commitments (impact edge)', commits_to: 'Commitment or decision commits to work (impact edge)',
  delivered_by: 'Milestone delivered by Jira work (impact edge)', blocks: 'Jira issue blocks work (impact edge)', contributes_to: 'Work contributes to a commitment (impact edge)',
  informs: 'Context only', owned_by: 'Context only', supported_by: 'Context only', contradicted_by: 'Context only', supersedes: 'Context only', references: 'Context only: a page links to a page or issue'
};

export function ExplorerView({ app }: { app: AppCtx }): ReactNode {
  const [refresh, setRefresh] = useState(0);
  return (
    <>
      <Traversal app={app} />
      {app.features.teamworkGraph && app.can('contribute') ? <TeamworkGraphSuggestions app={app} onProposed={() => setRefresh(n => n + 1)} /> : null}
      <Relationships key={refresh} app={app} />
      <Nodes app={app} />
    </>
  );
}

function Traversal({ app }: { app: AppCtx }): ReactNode {
  const assumptions = useLoad(() => call<{ items: Assumption[] }>('assumption.list', { workspaceId: app.workspace.id, limit: 100 }), [app.workspace.id]);
  const [source, setSource] = useState('');
  const [depth, setDepth] = useState(6);
  const [includeInferred, setInclude] = useState(true);
  const [graph, setGraph] = useState<GraphView | null>(null);
  const act = useAction();
  return (
    <section className="card" aria-labelledby="t-h">
      <h2 id="t-h">Recorded dependency paths <HelpTip topic="paths" /></h2>
      <p className="muted">Computed deterministically from reviewed relationships. A path shows what is recorded as linked. It does not prove causation.</p>
      <Gate load={assumptions}>
        {d => (
          <form className="row wrap end" onSubmit={e => { e.preventDefault(); void act.run(async () => setGraph(await call<GraphView>('graph.explore', { workspaceId: app.workspace.id, sourceType: 'assumption', sourceId: source, maxDepth: depth, includeInferred }))); }}>
            <Field label="Start from assumption"><select value={source} onChange={e => setSource(e.target.value)} required><option value="">Choose…</option>{d.items.filter(a => a.lifecycleState !== 'retired' && a.lifecycleState !== 'candidate').map(a => <option key={a.id} value={a.id}>{a.title}</option>)}</select></Field>
            <Field label="Max depth (1 to 6)"><input type="number" min={1} max={6} value={depth} onChange={e => setDepth(Number(e.target.value))} /></Field>
            <label className="check"><input type="checkbox" checked={includeInferred} onChange={e => setInclude(e.target.checked)} /> Include inferred relationships</label>
            <Button type="submit" kind="primary" busy={act.busy} disabled={!source}>Calculate paths</Button>
          </form>
        )}
      </Gate>
      {act.error ? <ErrorBox error={act.error} /> : null}
      {graph ? <PathTable graph={graph} /> : <p className="muted">Choose an assumption to calculate paths.</p>}
    </section>
  );
}

function PathTable({ graph }: { graph: GraphView }): ReactNode {
  const title = (id: string): string => graph.nodes[id]?.title ?? `${id} (missing)`;
  const edgeById = new Map(graph.edges.map(e => [e.id, e]));
  return (
    <>
      <p className="muted">Graph {graph.graphVersion}, policy {graph.policyVersion}. Examined {graph.truncation.nodeCount} node(s). Skipped: {graph.skipped.inactiveOrUnreviewed} inactive or unreviewed, {graph.skipped.contextOnly} context-only, {graph.skipped.invalidTypePair} invalid type pair, {graph.skipped.missingEndpoint} missing endpoint, {graph.skipped.missingProvenance} missing provenance.</p>
      {graph.truncation.truncated ? <div className="notice" role="note">Results are incomplete: traversal stopped at {graph.truncation.reason === 'max_depth' ? `depth ${graph.truncation.maxDepth}` : graph.truncation.reason === 'max_nodes' ? `${graph.truncation.maxNodes} nodes` : 'a limit'}.</div> : null}
      {graph.paths.length === 0 ? <Empty title="No recorded dependency paths">Exposure is unknown, not absent. Propose and review relationships below.</Empty> : (
        <table>
          <caption className="sr">Accessible table of impact paths. Each row is one path from the starting assumption.</caption>
          <thead><tr><th>Target</th><th>Class</th><th>Depth</th><th>Path</th><th>Relationships and provenance</th></tr></thead>
          <tbody>
            {graph.paths.map(p => (
              <tr key={p.id}>
                <td><strong>{title(p.targetNodeId)}</strong><br /><span className="muted">{p.targetNodeType.replace('_', ' ')}</span></td>
                <td><Pill kind={p.impactClass === 'confirmed_dependency' ? 'ok' : 'warn'}>{impactLabel[p.impactClass]}</Pill><br /><span className="muted">{p.confidenceClass === 'verified_only' ? 'All edges verified' : 'Includes inferred edge'}</span></td>
                <td>{p.direct ? 'Direct' : `Indirect (${p.depth})`}</td>
                <td><ol className="path">{p.pathNodeIds.map(n => <li key={n}>{title(n)}</li>)}</ol></td>
                <td>
                  <ul className="plain">{p.pathRelationshipIds.map(id => { const e = edgeById.get(id); return <li key={id}>{e ? <><strong>{e.relationshipType}</strong> <Pill kind={e.verificationClass === 'verified' ? 'ok' : 'warn'}>{e.verificationClass}</Pill> <span className="muted">reviewed by {e.reviewedBy ?? 'n/a'}{e.provenanceEvidenceIds.length ? `; evidence ${e.provenanceEvidenceIds.join(', ')}` : ''}</span></> : id}</li>; })}</ul>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

function Relationships({ app }: { app: AppCtx }): ReactNode {
  const [status, setStatus] = useState('');
  const list = usePaged<Relationship>('relationship.list', { workspaceId: app.workspace.id, ...(status ? { reviewState: status } : {}) }, []);
  const [adding, setAdding] = useState(false);
  const [reviewing, setReviewing] = useState<Relationship | null>(null);
  return (
    <section className="card" aria-labelledby="r-h">
      <div className="row between wrap"><div><h2 id="r-h">Relationships <HelpTip topic="explorer" /></h2><p className="muted">Proposals never affect paths. Only reviewed, active relationships participate.</p></div>
        <div className="row"><Field label="Review state"><select value={status} onChange={e => setStatus(e.target.value)}><option value="">All</option><option value="proposed">Proposed</option><option value="reviewed">Reviewed</option><option value="rejected">Rejected</option></select></Field>
          {app.can('contribute') ? <Button kind="primary" onClick={() => setAdding(true)}>Propose relationship</Button> : null}</div></div>
      {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : list.loading ? <Loading /> : list.items.length === 0 ? <Empty title="No relationships recorded">Relationships connect assumptions to milestones, commitments and Jira work. They need provenance and review before they count.</Empty> : (
        <>
          <table>
            <thead><tr><th>From</th><th>Type</th><th>To</th><th>State</th><th>Class</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>
              {list.items.map(r => (
                <tr key={r.id}>
                  <td>{r.fromNodeType.replace('_', ' ')}: {r.fromNodeId}</td>
                  <td>{r.relationshipType}</td>
                  <td>{r.toNodeType.replace('_', ' ')}: {r.toNodeId}</td>
                  <td><Pill kind={r.status === 'retracted' ? 'bad' : r.reviewState === 'reviewed' ? 'ok' : r.reviewState === 'rejected' ? 'bad' : 'warn'}>{r.status === 'retracted' ? 'Retracted' : r.reviewState}</Pill>{r.synthetic ? <> <Pill>Synthetic</Pill></> : null}{r.suggestedVia === 'teamwork_graph' ? <> <Pill>Suggested by Teamwork Graph</Pill></> : null}</td>
                  <td>{r.reviewState === 'reviewed' ? <Pill kind={r.verificationClass === 'verified' ? 'ok' : 'warn'}>{r.verificationClass}</Pill> : <span className="muted">Unreviewed</span>}</td>
                  <td>{app.can('review') && r.status === 'active' && r.reviewState !== 'rejected' ? <Button onClick={() => setReviewing(r)}>{r.reviewState === 'proposed' ? 'Review' : 'Retract'}</Button> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <LoadMore hasMore={list.hasMore} loading={list.loadingMore} onClick={() => void list.loadMore()} />
        </>
      )}
      {adding ? <ProposeDialog app={app} onClose={() => setAdding(false)} onDone={() => { setAdding(false); list.reload(); }} /> : null}
      {reviewing ? <ReviewDialog app={app} r={reviewing} onClose={() => setReviewing(null)} onDone={() => { setReviewing(null); list.reload(); }} /> : null}
    </section>
  );
}

function NodePicker({ app, label, type, onType, value, onChange }: { app: AppCtx; label: string; type: string; onType: (t: string) => void; value: string; onChange: (id: string) => void }): ReactNode {
  const nodes = useLoad(async () => {
    if (type === 'assumption') {
      const page = await call<{ items: Assumption[] }>('assumption.list', { workspaceId: app.workspace.id, limit: 100 });
      return page.items.map(a => ({ id: a.id, title: a.title }));
    }
    if (type === 'evidence') {
      const page = await call<{ items: { id: string; title: string | null }[] }>('evidence.list', { workspaceId: app.workspace.id, limit: 100 });
      return page.items.map(e => ({ id: e.id, title: e.title ?? e.id }));
    }
    const page = await call<{ items: NodeSummary[] }>('node.list', { workspaceId: app.workspace.id, nodeType: type, limit: 100 });
    return page.items.map(n => ({ id: n.id, title: n.title }));
  }, [type]);
  return (
    <fieldset className="fieldset"><legend>{label}</legend>
      <Field label="Type"><select value={type} onChange={e => { onType(e.target.value); onChange(''); }}>{NODE_TYPES.map(t => <option key={t} value={t}>{t.replace('_', ' ')}</option>)}</select></Field>
      <Field label="Record"><select value={value} onChange={e => onChange(e.target.value)} required><option value="">{nodes.loading ? 'Loading…' : nodes.error ? 'Could not load' : 'Choose…'}</option>{nodes.data?.map(n => <option key={n.id} value={n.id}>{n.title}</option>)}</select></Field>
    </fieldset>
  );
}

function ProposeDialog({ app, onClose, onDone }: { app: AppCtx; onClose: () => void; onDone: () => void }): ReactNode {
  const act = useAction();
  const [fromType, setFromType] = useState('assumption');
  const [from, setFrom] = useState('');
  const [toType, setToType] = useState('milestone');
  const [to, setTo] = useState('');
  const [type, setType] = useState('constrains');
  const [why, setWhy] = useState('');
  return (
    <Dialog title="Propose relationship" onClose={onClose} wide>
      <form onSubmit={e => { e.preventDefault(); void act.run(async () => { await call('relationship.propose', { workspaceId: app.workspace.id, fromNodeType: fromType, fromNodeId: from, toNodeType: toType, toNodeId: to, relationshipType: type, rationale: why }); onDone(); }); }}>
        <div className="cols"><NodePicker app={app} label="From" type={fromType} onType={setFromType} value={from} onChange={setFrom} /><NodePicker app={app} label="To" type={toType} onType={setToType} value={to} onChange={setTo} /></div>
        <Field label="Relationship type" hint={EDGE_HELP[type]}><select value={type} onChange={e => setType(e.target.value)}>{EDGE_TYPES.map(t => <option key={t}>{t}</option>)}</select></Field>
        <Field label="Rationale" hint="Why this link is recorded. A reviewer will verify it."><textarea value={why} onChange={e => setWhy(e.target.value)} minLength={8} maxLength={1000} rows={3} required /></Field>
        {act.error ? <ErrorBox error={act.error} /> : null}
        <div className="actions"><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={act.busy}>Propose</Button></div>
      </form>
    </Dialog>
  );
}

function ReviewDialog({ app, r, onClose, onDone }: { app: AppCtx; r: Relationship; onClose: () => void; onDone: () => void }): ReactNode {
  const act = useAction();
  const [why, setWhy] = useState('');
  const [decision, setDecision] = useState<'verified' | 'inferred' | 'rejected'>('verified');
  const retract = r.reviewState === 'reviewed';
  return (
    <Dialog title={retract ? 'Retract relationship' : 'Review relationship'} onClose={onClose}>
      <p><strong>{r.fromNodeId}</strong> {r.relationshipType} <strong>{r.toNodeId}</strong></p>
      <p className="muted">Proposed by {r.createdBy} on {formatDate(r.createdAt)}: {r.rationale}</p>
      {r.provenanceEvidenceIds.length ? <p className="muted">Provenance evidence: {r.provenanceEvidenceIds.join(', ')}</p> : <p className="muted">No evidence attached. Your review is the provenance.</p>}
      {!retract ? <Field label="Decision"><select value={decision} onChange={e => setDecision(e.target.value as typeof decision)}><option value="verified">Verified: confirmed dependency</option><option value="inferred">Inferred: plausible but not verified</option><option value="rejected">Rejected</option></select></Field> : null}
      <Field label="Rationale (required)"><input value={why} onChange={e => setWhy(e.target.value)} minLength={8} maxLength={1000} /></Field>
      {act.error ? <ErrorBox error={act.error} /> : null}
      <div className="actions"><Button onClick={onClose}>Cancel</Button><Button kind={retract ? 'danger' : 'primary'} busy={act.busy} disabled={why.trim().length < 8} onClick={() => void act.run(async () => { await call(retract ? 'relationship.retract' : 'relationship.review', { workspaceId: app.workspace.id, relationshipId: r.id, expectedVersion: r.version, ...(retract ? {} : { decision }), rationale: why }); onDone(); })}>{retract ? 'Retract' : 'Save review'}</Button></div>
    </Dialog>
  );
}

function Nodes({ app }: { app: AppCtx }): ReactNode {
  const list = usePaged<NodeSummary>('node.list', { workspaceId: app.workspace.id }, []);
  const act = useAction();
  const [type, setType] = useState('milestone');
  const [title, setTitle] = useState('');
  return (
    <section className="card" aria-labelledby="n-h">
      <h2 id="n-h">Milestones, commitments and decisions</h2>
      <p className="muted">Organisational nodes you can link to assumptions. Jira issues and Confluence pages come from synced sources.</p>
      {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : list.loading ? <Loading /> : list.items.length === 0 ? <Empty title="No nodes recorded" /> : (
        <><ul className="list">{list.items.map(n => <li key={n.id}><strong>{n.title}</strong> <span className="muted">{n.type.replace('_', ' ')} · {n.id}</span></li>)}</ul><LoadMore hasMore={list.hasMore} loading={list.loadingMore} onClick={() => void list.loadMore()} /></>
      )}
      {app.can('contribute') ? (
        <form className="row wrap end" onSubmit={e => { e.preventDefault(); void act.run(async () => { await call('node.create', { workspaceId: app.workspace.id, nodeType: type, title }); setTitle(''); list.reload(); }); }}>
          <Field label="Type"><select value={type} onChange={e => setType(e.target.value)}>{['milestone', 'commitment', 'decision', 'workstream_team'].map(t => <option key={t} value={t}>{t.replace('_', ' ')}</option>)}</select></Field>
          <Field label="Title"><input value={title} onChange={e => setTitle(e.target.value)} minLength={3} maxLength={160} required /></Field>
          <Button type="submit" busy={act.busy}>Add node</Button>
        </form>
      ) : null}
      {act.error ? <ErrorBox error={act.error} /> : null}
    </section>
  );
}





function TeamworkGraphSuggestions({ app, onProposed }: { app: AppCtx; onProposed: () => void }): ReactNode {
  const [kind, setKind] = useState<'jira_issue' | 'confluence_page'>('jira_issue');
  const [nodeId, setNodeId] = useState('');
  const [result, setResult] = useState<SuggestionResult | null>(null);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [outcome, setOutcome] = useState<string | null>(null);
  const find = useAction();
  const propose = useAction();
  const items = useLoad(async () => (await call<{ items: NodeSummary[] }>('node.list', { workspaceId: app.workspace.id, nodeType: kind, limit: 100 })).items, [kind]);
  const chosen = result?.suggestions.filter(s => picked[s.key] && !s.alreadyRecorded) ?? [];
  return (
    <section className="card" aria-labelledby="twg-h">
      <h2 id="twg-h">Suggestions from Teamwork Graph <HelpTip topic="twg" /></h2>
      <p className="muted">Preview feature. Finds Jira issues related to a synced issue (blocks, child, parent) and pages linked from a synced page, as you. Suggestions become <strong>proposals</strong> that a reviewer must still verify; they never count toward paths until then.</p>
      <form className="row wrap end" onSubmit={e => { e.preventDefault(); setOutcome(null); setPicked({}); void find.run(async () => setResult(await call<SuggestionResult>('twg.suggest', { workspaceId: app.workspace.id, nodeType: kind, nodeId }))); }}>
        <Field label="Item type"><select value={kind} onChange={e => { setKind(e.target.value as typeof kind); setNodeId(''); setResult(null); }}><option value="jira_issue">Jira issue</option><option value="confluence_page">Confluence page</option></select></Field>
        <Field label="Synced item" hint="Only items from synced sources can be linked"><select value={nodeId} onChange={e => setNodeId(e.target.value)} required><option value="">{items.loading ? 'Loading…' : items.error ? 'Could not load' : 'Choose…'}</option>{items.data?.map(n => <option key={n.id} value={n.id}>{n.title}</option>)}</select></Field>
        <Button type="submit" busy={find.busy} disabled={!nodeId}>Find related work</Button>
      </form>
      {find.error ? <ErrorBox error={find.error} /> : null}
      {result ? (
        <>
          <p className="muted">Origin: <strong>{result.origin.title}</strong>. {result.notes.join(' ')}</p>
          {result.suggestions.length === 0 ? <Empty title="No relationships to suggest">Teamwork Graph linked nothing to this item that is also in your synced sources.</Empty> : (
            <table>
              <caption className="sr">Suggested relationships from Teamwork Graph</caption>
              <thead><tr><th><span className="sr">Select</span></th><th>From</th><th>Type</th><th>To</th><th>Why</th><th>State</th></tr></thead>
              <tbody>
                {result.suggestions.map(s => (
                  <tr key={s.key}>
                    <td><input type="checkbox" aria-label={`Select ${s.relationshipType} from ${s.fromNodeId} to ${s.toNodeId}`} disabled={s.alreadyRecorded} checked={Boolean(picked[s.key])} onChange={e => setPicked(p => ({ ...p, [s.key]: e.target.checked }))} /></td>
                    <td>{s.fromNodeType.replace('_', ' ')}: {s.fromNodeId}</td>
                    <td>{s.relationshipType} {s.impactEligible ? null : <Pill>Context only</Pill>}</td>
                    <td>{s.toNodeType.replace('_', ' ')}: {s.toNodeId}</td>
                    <td className="muted">{s.explanation} Related: {s.relatedTitle}</td>
                    <td>{s.alreadyRecorded ? <Pill>Already recorded</Pill> : <Pill kind="warn">Not yet proposed</Pill>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {result.unmatched.length > 0 ? (
            <details><summary>{result.unmatched.length} related object(s) not usable</summary>
              <ul className="plain">{result.unmatched.map(u => <li key={`${u.via}-${u.ari}`} className="muted">{u.title || u.ari}: {u.reason === 'not_in_synced_sources' ? 'not in this workspace\'s synced sources. Sync its project or space first.' : 'no impact type fits this link.'}</li>)}</ul>
            </details>
          ) : null}
          {chosen.length > 0 ? (
            <div className="row">
              <Button kind="primary" busy={propose.busy} onClick={() => void propose.run(async () => {
                const out = await call<{ proposed: unknown[]; skipped: unknown[] }>('twg.propose', { workspaceId: app.workspace.id, nodeType: kind, nodeId, selections: chosen.map(s => s.key) });
                setOutcome(`${out.proposed.length} proposal(s) recorded, ${out.skipped.length} skipped. Nothing is verified. A reviewer must review them in the Relationships list.`);
                setPicked({});
                onProposed();
                setResult(await call<SuggestionResult>('twg.suggest', { workspaceId: app.workspace.id, nodeType: kind, nodeId }));
              })}>Propose {chosen.length} selected</Button>
              <span className="muted">Proposals only. Nothing is verified.</span>
            </div>
          ) : null}
        </>
      ) : null}
      {propose.error ? <ErrorBox error={propose.error} /> : null}
      {outcome ? <div className="notice ok" role="status">{outcome}</div> : null}
    </section>
  );
}




