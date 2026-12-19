import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError, call } from './api';

/* ---------- async data ---------- */

export interface Loaded<T> {
  data: T | null;
  error: ApiError | null;
  loading: boolean;
  reload: () => void;
}

export function useLoad<T>(loader: () => Promise<T>, deps: readonly unknown[]): Loaded<T> {
  const [state, setState] = useState<{ data: T | null; error: ApiError | null; loading: boolean }>({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setState(s => ({ ...s, loading: true, error: null }));
    loader().then(
      data => live && setState({ data, error: null, loading: false }),
      (error: unknown) => live && setState({ data: null, error: error instanceof ApiError ? error : new ApiError('CLIENT_ERROR', 'Unexpected error.'), loading: false })
    );
    return () => {
      live = false;
    };
  }, [...deps, tick]);
  const reload = useCallback(() => setTick(t => t + 1), []);
  return { ...state, reload };
}

interface PageData<T> {
  items: T[];
  nextCursor: string | null;
}

export function usePaged<T>(name: string, payload: Record<string, unknown>, deps: readonly unknown[]) {
  const [items, setItems] = useState<T[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [tick, setTick] = useState(0);
  const key = JSON.stringify(payload);
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    call<PageData<T>>(name, { ...payload, limit: 25 }).then(
      page => {
        if (!live) return;
        setItems(page.items);
        setCursor(page.nextCursor);
        setLoading(false);
      },
      (e: unknown) => {
        if (!live) return;
        setError(e instanceof ApiError ? e : new ApiError('CLIENT_ERROR', 'Unexpected error.'));
        setLoading(false);
      }
    );
    return () => {
      live = false;
    };
  }, [name, key, tick, ...deps]);
  const loadMore = async (): Promise<void> => {
    if (!cursor) return;
    setMore(true);
    try {
      const page = await call<PageData<T>>(name, { ...payload, limit: 25, cursor });
      setItems(prev => [...prev, ...page.items]);
      setCursor(page.nextCursor);
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError('CLIENT_ERROR', 'Unexpected error.'));
    } finally {
      setMore(false);
    }
  };
  return { items, error, loading, loadingMore: more, hasMore: cursor !== null, loadMore, reload: () => setTick(t => t + 1) };
}

/* ---------- states ---------- */

export function Loading({ label = 'Loading' }: { label?: string }): ReactNode {
  return (
    <div className="state" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" /> {label}…
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }): ReactNode {
  return (
    <div className="state empty">
      <p className="empty-title">{title}</p>
      {children ? <p>{children}</p> : null}
    </div>
  );
}

const ERROR_HELP: Partial<Record<string, string>> = {
  FORBIDDEN: 'Your workspace role does not allow this. Ask a workspace admin to change your role.',
  NOT_FOUND: 'This record does not exist, or you are not a member of its workspace.',
  CONFLICT_VERSION: 'Someone else changed this record, or the action is no longer valid. Reload and try again.',
  SOURCE_ACCESS_LOST: 'Jira or Confluence denied access. Check your permissions on the source.',
  SOURCE_UNAVAILABLE: 'Jira or Confluence did not respond. Nothing was assumed to have succeeded. Try again shortly.',
  RATE_LIMITED: 'The source is rate limiting requests. Wait a moment and retry.',
  UNAUTHENTICATED: 'Sign in to Atlassian and reopen ASMPT0.',
  CLIENT_ERROR: 'Open ASMPT0 from Jira (Apps > ASMPT0). The page cannot call its backend outside Jira.'
};

export function ErrorBox({ error, onRetry }: { error: ApiError; onRetry?: () => void }): ReactNode {
  return (
    <div className={`notice ${error.code === 'FORBIDDEN' || error.code === 'NOT_FOUND' ? 'forbidden' : 'error'}`} role="alert">
      <div>
        <strong>{error.code === 'FORBIDDEN' ? 'Not permitted' : error.code === 'NOT_FOUND' ? 'Not available' : 'Something went wrong'}</strong>
        <p>{error.message}</p>
        {ERROR_HELP[error.code] ? <p className="muted">{ERROR_HELP[error.code]}</p> : null}
        {error.requestId ? <p className="muted">Reference: {error.requestId}</p> : null}
      </div>
      {onRetry ? <button type="button" className="btn" onClick={onRetry}>Retry</button> : null}
    </div>
  );
}

export function Gate<T>({ load, children, empty }: { load: Loaded<T>; children: (data: T) => ReactNode; empty?: (data: T) => ReactNode | null }): ReactNode {
  if (load.loading && !load.data) return <Loading />;
  if (load.error) return <ErrorBox error={load.error} onRetry={load.reload} />;
  if (!load.data) return null;
  const e = empty?.(load.data);
  return e ?? children(load.data);
}

/* ---------- controls ---------- */

export function Pill({ kind, children }: { kind?: string; children: ReactNode }): ReactNode {
  return <span className={`pill ${kind ?? ''}`}>{children}</span>;
}

export const lifecycleLabel: Record<string, string> = {
  candidate: 'Candidate (unreviewed)', active: 'Active', challenged: 'Challenged', invalidated: 'Invalidated', reinstated: 'Reinstated', retired: 'Retired'
};
export const reviewLabel: Record<string, string> = { unreviewed: 'Unreviewed', verified: 'Verified', rejected: 'Rejected', superseded: 'Superseded' };
export const freshnessLabel: Record<string, string> = { current: 'Current', stale: 'Stale', source_deleted: 'Source deleted', access_lost: 'Access lost', unknown: 'Freshness unknown' };
export const polarityLabel: Record<string, string> = { supports: 'Supports', contradicts: 'Contradicts', contextual: 'Contextual', unknown: 'Polarity unknown' };
export const impactLabel: Record<string, string> = { confirmed_dependency: 'Confirmed recorded dependency', possible_exposure: 'Possible exposure', context_only: 'Context only', unknown: 'Unknown' };

export function Button({ children, onClick, kind = 'default', disabled, type = 'button', busy }: { children: ReactNode; onClick?: () => void; kind?: 'default' | 'primary' | 'danger'; disabled?: boolean; type?: 'button' | 'submit'; busy?: boolean }): ReactNode {
  return (
    <button type={type} className={`btn ${kind}`} onClick={onClick} disabled={disabled || busy} aria-busy={busy || undefined}>
      {busy ? 'Working…' : children}
    </button>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }): ReactNode {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

const FOCUSABLE = 'a[href],button:not([disabled]),textarea,input,select,[tabindex]:not([tabindex="-1"])';

/** Modal with focus trap, Escape to close and focus restoration. */
export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const node = ref.current;
    node?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        closeRef.current();
      } else if (event.key === 'Tab' && node) {
        const items = [...node.querySelectorAll<HTMLElement>(FOCUSABLE)];
        const first = items[0];
        const last = items[items.length - 1];
        if (!first || !last) return;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      previous?.focus();
    };
  }, []);
  return (
    <div className="overlay" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className={`dialog ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <header>
          <h2>{title}</h2>
          <button type="button" className="btn" aria-label="Close dialog" onClick={onClose}>Close</button>
        </header>
        {children}
      </div>
    </div>
  );
}

/** Runs an action and surfaces its error inline. Consequential actions never show optimistic success. */
export function useAction(): { run: (fn: () => Promise<unknown>) => Promise<boolean>; busy: boolean; error: ApiError | null; clear: () => void } {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const run = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError('CLIENT_ERROR', 'Unexpected error.'));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { run, busy, error, clear: () => setError(null) };
}

export function LoadMore({ hasMore, loading, onClick }: { hasMore: boolean; loading: boolean; onClick: () => void }): ReactNode {
  return hasMore ? <div className="more"><Button onClick={onClick} busy={loading}>Load more</Button></div> : null;
}



