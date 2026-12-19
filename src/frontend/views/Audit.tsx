import { HelpTip } from '../help';
import { useState, type ReactNode } from 'react';
import { formatDate } from '../api';
import type { AppCtx, AuditEvent } from '../types';
import { Empty, ErrorBox, Field, LoadMore, Loading, usePaged } from '../ui';

export function AuditView({ app }: { app: AppCtx }): ReactNode {
  const [entityType, setEntity] = useState('');
  const list = usePaged<AuditEvent>('audit.list', { workspaceId: app.workspace.id, ...(entityType ? { entityType } : {}) }, []);
  return (
    <section className="card">
      <div className="row between wrap">
        <div><h2>Append-only history <HelpTip topic="audit" /></h2><p className="muted">Read-only. Newest first. Metadata contains no source content or credentials.</p></div>
        <Field label="Entity"><select value={entityType} onChange={e => setEntity(e.target.value)}><option value="">All</option>{['workspace', 'assumption', 'evidence', 'relationship', 'investigation', 'intervention', 'source', 'job', 'source_object'].map(t => <option key={t}>{t}</option>)}</select></Field>
      </div>
      {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : list.loading ? <Loading /> : list.items.length === 0 ? <Empty title="No audit events">Events appear as soon as anything changes in this workspace.</Empty> : (
        <>
          <table>
            <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Entity</th><th>Rationale</th><th>Version</th><th>Correlation ID</th></tr></thead>
            <tbody>
              {list.items.map(e => (
                <tr key={e.id}>
                  <td>{formatDate(e.occurredAt)}</td>
                  <td>{e.actorType === 'system' ? 'System' : e.actorRef}</td>
                  <td>{e.action}</td>
                  <td>{e.entityType}<br /><span className="muted">{e.entityId}</span></td>
                  <td>{e.rationale ?? <span className="muted">None</span>}</td>
                  <td>{e.beforeVersion !== null || e.afterVersion !== null ? `${e.beforeVersion ?? '·'} to ${e.afterVersion ?? '·'}` : ''}</td>
                  <td><code>{e.correlationId}</code></td>
                </tr>
              ))}
            </tbody>
          </table>
          <LoadMore hasMore={list.hasMore} loading={list.loadingMore} onClick={() => void list.loadMore()} />
        </>
      )}
    </section>
  );
}

