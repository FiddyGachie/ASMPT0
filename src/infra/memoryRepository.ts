import type { Entry, ListOptions, ListResult, Repository } from '../ports/repository';

/** In-memory repository for automated tests only. Mirrors KVS semantics: sorted keys, cursor paging, atomic create. */
export class MemoryRepository implements Repository {
  readonly data = new Map<string, unknown>();
  readonly locks = new Map<string, number>();
  now = (): number => Date.now();

  async get<T>(key: string): Promise<T | undefined> {
    const value = this.data.get(key);
    return value === undefined ? undefined : (structuredClone(value) as T);
  }

  async create<T>(key: string, value: T): Promise<boolean> {
    if (this.data.has(key)) return false;
    this.data.set(key, structuredClone(value));
    return true;
  }

  async put<T>(key: string, value: T): Promise<void> {
    this.data.set(key, structuredClone(value));
  }

  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }

  async list<T>(prefix: string, options: ListOptions = {}): Promise<ListResult<T>> {
    const limit = options.limit ?? 25;
    const keys = [...this.data.keys()].filter(k => k.startsWith(prefix)).sort();
    const start = options.cursor ? keys.findIndex(k => k > (options.cursor as string)) : 0;
    if (start < 0) return { entries: [], nextCursor: null };
    const slice = keys.slice(start, start + limit);
    const entries: Entry<T>[] = slice.map(key => ({ key, value: structuredClone(this.data.get(key)) as T }));
    const last = slice[slice.length - 1];
    const hasMore = start + limit < keys.length;
    return { entries, nextCursor: hasMore && last ? last : null };
  }

  async acquireLock(key: string, ttlSeconds: number): Promise<(() => Promise<void>) | null> {
    const expiry = this.locks.get(key);
    if (expiry !== undefined && expiry > this.now()) return null;
    this.locks.set(key, this.now() + ttlSeconds * 1000);
    return async () => {
      this.locks.delete(key);
    };
  }
}

