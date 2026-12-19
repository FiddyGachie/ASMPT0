import { AppError } from '../domain/errors';
import { withRetry, type RetryOptions } from '../domain/retry';

export interface HttpResponse {
  status: number;
  retryAfterSeconds: number | null;
  json(): Promise<unknown>;
}

export type Requester = (method: 'GET' | 'POST', path: string, body?: unknown) => Promise<HttpResponse>;

export type Json = Record<string, unknown>;

export const asRecord = (value: unknown): Json => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {});
export const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
export const asString = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback);
export const asBoolean = (value: unknown): boolean => value === true;
export const asNumber = (value: unknown, fallback = 0): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

export interface RetryableError extends AppError {
  retryAfterMs?: number;
}

/** Maps an HTTP status to a typed error. Provider response bodies are never included in messages. */
export function errorForStatus(status: number, retryAfterSeconds: number | null): AppError {
  if (status === 401 || status === 403) return new AppError('SOURCE_ACCESS_LOST', 'The source denied access.');
  if (status === 429) {
    const error: RetryableError = new AppError('RATE_LIMITED', 'The source is rate limiting requests.', true);
    if (retryAfterSeconds !== null) error.retryAfterMs = Math.min(retryAfterSeconds, 30) * 1000;
    return error;
  }
  if (status >= 500) return new AppError('SOURCE_UNAVAILABLE', 'The source is temporarily unavailable.', true);
  return new AppError('SOURCE_UNAVAILABLE', 'The source rejected the request.');
}

/**
 * Idempotent read with bounded retries. Returns undefined for 404 so callers can decide whether
 * that means deleted or inaccessible (the two are indistinguishable for Jira).
 */
export async function readJson(request: Requester, method: 'GET' | 'POST', path: string, retry: RetryOptions, body?: unknown): Promise<unknown | undefined> {
  return withRetry(async () => {
    const response = await request(method, path, body);
    if (response.status === 404) return undefined;
    if (response.status < 200 || response.status >= 300) throw errorForStatus(response.status, response.retryAfterSeconds);
    return response.json();
  }, retry);
}

export function plainTextFromAdf(node: unknown, budget = { remaining: 4000 }): string {
  if (budget.remaining <= 0 || !node || typeof node !== 'object') return '';
  const record = node as Json;
  let text = '';
  if (typeof record.text === 'string') {
    text += record.text.slice(0, budget.remaining);
    budget.remaining -= text.length;
  }
  for (const child of asArray(record.content)) {
    text += plainTextFromAdf(child, budget);
    if (budget.remaining <= 0) break;
  }
  if (record.type === 'paragraph' || record.type === 'heading') text += '\n';
  return text;
}

export function plainTextFromStorage(html: string, max = 4000): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim()
    .slice(0, max);
}


