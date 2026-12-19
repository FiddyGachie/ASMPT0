import { AppError } from './errors';

export interface RetryOptions {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  sleep: (ms: number) => Promise<void>;
  random: () => number;
}

/** Exponential backoff with full jitter, bounded. */
export function backoffDelay(attempt: number, opts: Pick<RetryOptions, 'baseDelayMs' | 'maxDelayMs' | 'random'>, retryAfterMs?: number): number {
  const exp = Math.min(opts.maxDelayMs, opts.baseDelayMs * 2 ** Math.max(0, attempt - 1));
  const jittered = Math.floor(opts.random() * exp);
  return Math.min(opts.maxDelayMs, Math.max(jittered, retryAfterMs ?? 0));
}

/**
 * Retries only transient AppErrors. Permanent errors (authorization, validation, not found) are
 * rethrown immediately. Callers must not use this for non-idempotent writes.
 */
export async function withRetry<T>(operation: (attempt: number) => Promise<T>, opts: RetryOptions): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= opts.maxAttempts; attempt += 1) {
    try {
      return await operation(attempt);
    } catch (error) {
      lastError = error;
      if (!(error instanceof AppError) || !error.transient || attempt === opts.maxAttempts) throw error;
      const retryAfter = (error as AppError & { retryAfterMs?: number }).retryAfterMs;
      await opts.sleep(backoffDelay(attempt, opts, retryAfter));
    }
  }
  throw lastError;
}

