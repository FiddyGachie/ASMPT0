import type { ReactNode } from 'react';
import { call, formatDate } from '../api';
import type { AppCtx, DashboardSummary, View } from '../types';
import { RovoButton } from '../components/RovoButton';
import { Empty, Gate, Pill, useLoad } from '../ui';

interface Tile { label: string; value: number; note: string; view: View; tone?: 'ok' | 'warn' | 'bad'; focus?: Record<string, string> }

export function OverviewView({ app }: { app: AppCtx }): ReactNode {
  const load = useLoad(() => call<DashboardSummary>('dashboard.getSummary', { workspaceId: app.workspace.id }), [app.workspace.id]);
  return (
    <Gate load={load}>
      {s => {
        const c = s.counts;
        const tiles: Tile[] = [
          { label: 'Active assumptions', value: c.activeAssumptions, note: 'Accepted and not retired', view: 'assumptions', tone: c.activeAssumptions > 0 ? 'ok' : undefined, focus: { lifecycle: 'active' } },
          { label: 'Challenged assumptions', value: c.challengedAssumptions, note: 'Verified contradiction or mixed evidence', view: 'assumptions', tone: c.challengedAssumptions > 0 ? 'warn' : undefined, focus: { lifecycle: 'challenged' } },
          { label: 'Candidates to review', value: c.candidateAssumptions, note: 'Not yet accepted', view: 'assumptions', tone: c.candidateAssumptions > 0 ? 'warn' : undefined, focus: { lifecycle: 'candidate' } },
          { label: 'Evidence awaiting review', value: c.evidenceAwaitingReview, note: 'Unreviewed evidence is not counted', view: 'evidence', tone: c.evidenceAwaitingReview > 0 ? 'warn' : undefined },
          { label: 'Stale or inaccessible evidence', value: c.staleOrInaccessibleEvidence, note: 'Needs re-checking, not proof of falsity', view: 'evidence', tone: c.staleOrInaccessibleEvidence > 0 ? 'warn' : undefined },
          { label: 'Open investigations', value: c.openInvestigations, note: 'Awaiting reviewer decisions', view: 'investigations', tone: c.openInvestigations > 0 ? 'warn' : undefined },
          { label: 'Work exposed (confirmed)', value: c.exposedNodes.confirmed, note: 'All-verified recorded paths', view: 'investigations', tone: c.exposedNodes.confirmed > 0 ? 'bad' : undefined },
          { label: 'Work exposed (possible)', value: c.exposedNodes.possible, note: 'Paths include inferred links', view: 'investigations', tone: c.exposedNodes.possible > 0 ? 'warn' : undefined },
          { label: 'Interventions pending', value: c.pendingInterventions, note: 'Awaiting approval or execution', view: 'interventions', tone: c.pendingInterventions > 0 ? 'warn' : undefined }
        ];
        const nothing = s.counts.activeAssumptions + s.counts.candidateAssumptions + s.counts.challengedAssumptions === 0 && s.sources.total === 0;
        return (
          <>
            {nothing ? (
              <section className="card">
                <Empty title="Nothing recorded yet">Next: connect a Jira project or Confluence space under Workspaces, then record your first assumption under Assumptions. Metrics here are computed only from records in this workspace.</Empty>
                <div className="actions center">
                  <button type="button" className="btn primary" onClick={() => app.go('workspaces')}>Connect sources</button>
                  <button type="button" className="btn" onClick={() => app.go('assumptions')}>Record an assumption</button>
                </div>
              </section>
            ) : null}
            <div className="row between section-bar"><h2>Workspace overview</h2><RovoButton prompt={"Show me a summary of workspace " + app.workspace.name} /></div>
          <ul className="tiles" aria-label="Workspace metrics">
              {tiles.map(t => (
                <li key={t.label}>
                  <button type="button" className={`tile ${t.tone ? `tone-${t.tone}` : ''}`} onClick={() => app.go(t.view, t.focus)} aria-label={`${t.label}: ${t.value}. Open details`}>
                    <span className="tile-value">{t.value}</span>
                    <span className="tile-label">{t.label}</span>
                    <span className="muted">{t.note}</span>
                  </button>
                </li>
              ))}
            </ul>
            {s.truncated ? <div className="notice" role="note">Some counts reached read limits and may be understated.</div> : null}
            <section className="card" aria-labelledby="src-h">
              <h2 id="src-h">Source coverage</h2>
              {s.sources.items.length === 0 ? <Empty title="No sources connected">Only explicitly selected Jira projects and Confluence spaces are read.</Empty> : (
                <table>
                  <thead><tr><th>Source</th><th>Health</th><th>Last successful sync</th><th>Items</th></tr></thead>
                  <tbody>
                    {s.sources.items.map(src => (
                      <tr key={src.id}>
                        <td>{src.provider === 'jira' ? 'Jira' : 'Confluence'} {src.containerKey}: {src.displayName}</td>
                        <td><Pill kind={src.health === 'ok' ? 'ok' : src.health === 'never_synced' ? '' : 'bad'}>{src.health === 'never_synced' ? 'Never synced' : src.health === 'ok' ? 'Healthy' : src.health === 'access_lost' ? 'Access lost' : 'Degraded'}</Pill>{src.lastErrorCode ? <span className="muted"> {src.lastErrorCode}</span> : null}</td>
                        <td>{formatDate(src.lastSuccessfulSyncAt)}</td>
                        <td>{src.itemCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
            <section className="card" aria-labelledby="chg-h">
              <h2 id="chg-h">Recent source changes</h2>
              {s.recentChanges.length === 0 ? <Empty title="No changes detected">Changes appear after a source sync or event finds different content.</Empty> : (
                <table>
                  <thead><tr><th>Detected</th><th>Source object</th><th>Change</th><th>Evidence affected</th></tr></thead>
                  <tbody>{s.recentChanges.map(ch => <tr key={ch.id}><td>{formatDate(ch.detectedAt)}</td><td>{ch.provider} {ch.objectId}</td><td>{ch.changeClass}</td><td>{ch.affectedEvidenceIds.length}</td></tr>)}</tbody>
                </table>
              )}
            </section>
          </>
        );
      }}
    </Gate>
  );
}


