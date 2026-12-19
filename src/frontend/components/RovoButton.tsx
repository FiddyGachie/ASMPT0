import { useState, type ReactNode } from 'react';
import { ApiError, openRovo } from '../api';

interface RovoButtonProps {
  /** If provided, opens the agent with this pre-filled prompt. */
  prompt?: string;
  /** Button label. Defaults to "Chat with programme assistant". */
  label?: string;
  /** If true, renders as a small icon-only button (use for dense layouts). */
  compact?: boolean;
  className?: string;
}

/**
 * Opens the Rovo chat sidebar with the ASMPT0 Investigator agent.
 * Gracefully degrades: if Rovo is not enabled, shows an inline notice instead of crashing.
 */
export function RovoButton({ prompt, label = 'Chat with programme assistant', compact = false, className = '' }: RovoButtonProps): ReactNode {
  const [status, setStatus] = useState<'idle' | 'busy' | 'unavailable'>('idle');
  const [reason, setReason] = useState('');

  const open = async (): Promise<void> => {
    setStatus('busy');
    setReason('');
    try {
      await openRovo(prompt);
      setStatus('idle');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not open Rovo Chat.';
      setReason(msg);
      setStatus('unavailable');
    }
  };

  return (
    <span className={`rovo-entry ${className}`}>
      <button
        type="button"
        className={`btn rovo-btn ${compact ? 'compact' : ''}`}
        onClick={() => void open()}
        disabled={status === 'busy'}
        aria-busy={status === 'busy' || undefined}
        aria-label={compact ? label : undefined}
        title={compact ? label : undefined}
      >
        {/* Rovo sparkle / chat icon */}
        <span className="rovo-icon" aria-hidden="true">✦</span>
        {!compact && <span>{status === 'busy' ? 'Opening…' : label}</span>}
      </button>
      {status === 'unavailable' && (
        <span className="rovo-notice" role="alert">
          {reason} You can still use all features in the ASMPT0 app.
        </span>
      )}
    </span>
  );
}
