import { AppError } from '../domain/errors';
import { migrateRecord } from '../domain/migrations';

export interface ListOptions {
  cursor?: string | null;
  limit?: number;
}

export interface Entry<T> {
  key: string;
  value: T;
}

export interface ListResult<T> {
  entries: Entry<T>[];
  nextCursor: string | null;
}

/**
 * Persistence boundary. Domain and services never touch the Forge SDK directly.
 * `create` is atomic (fails if the key exists). `acquireLock` gives short-lived mutual
 * exclusion, because Forge KVS has no conditional update on plain keys.
 */
export interface Repository {
  get<T>(key: string): Promise<T | undefined>;
  /** Atomic create. Returns false when the key already exists. */
  create<T>(key: string, value: T): Promise<boolean>;
  put<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  list<T>(prefix: string, options?: ListOptions): Promise<ListResult<T>>;
  /** Returns a release function, or null when the lock is held elsewhere. Locks expire. */
  acquireLock(key: string, ttlSeconds: number): Promise<(() => Promise<void>) | null>;
}

export const DEFAULT_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;

export function clampLimit(limit: number | undefined): number {
  if (limit === undefined) return DEFAULT_PAGE_SIZE;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
    throw new AppError('VALIDATION_ERROR', `Limit must be an integer between 1 and ${MAX_PAGE_SIZE}.`);
  }
  return limit;
}

/** Read-check-write under a lock with an expected version. Stale versions return CONFLICT_VERSION. */
export async function updateVersioned<T extends { version: number }>(
  repo: Repository,
  key: string,
  expectedVersion: number,
  mutate: (current: T) => T | Promise<T>
): Promise<T> {
  const release = await repo.acquireLock(`lock:${key}`, 30);
  if (!release) throw new AppError('CONFLICT_VERSION', 'The record is being modified. Reload and retry.');
  try {
    const stored = await repo.get<T>(key);
    if (!stored) throw new AppError('NOT_FOUND', 'Record not found.');
    const current = migrateRecord<T>(stored);
    if (current.version !== expectedVersion) throw new AppError('CONFLICT_VERSION', 'The record changed. Reload it and retry.');
    const next = await mutate(current);
    await repo.put(key, next);
    return next;
  } finally {
    await release();
  }
}

/** Collect every page up to a hard bound. Used only for bounded per-workspace sets. */
export async function listAll<T>(repo: Repository, prefix: string, hardLimit = 1000): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | null = null;
  do {
    const page: ListResult<T> = await repo.list<T>(prefix, { cursor, limit: MAX_PAGE_SIZE });
    for (const entry of page.entries) {
      out.push(entry.value);
      if (out.length >= hardLimit) return out;
    }
    cursor = page.nextCursor;
  } while (cursor);
  return out;
}


