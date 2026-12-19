import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, unknown>();
const calls: { op: string; key?: string; options?: unknown; prefix?: string; cursor?: string; limit?: number }[] = [];

vi.mock('@forge/kvs', () => {
  const kvs = {
    get: async (key: string) => store.get(key),
    set: async (key: string, value: unknown, options?: { keyPolicy?: string; ttl?: unknown }) => {
      calls.push({ op: 'set', key, options });
      if (options?.keyPolicy === 'FAIL_IF_EXISTS' && store.has(key)) {
        throw Object.assign(new Error('Key already exists'), { code: 'KEY_ALREADY_EXISTS', responseDetails: { status: 409 } });
      }
      store.set(key, value);
    },
    delete: async (key: string) => void store.delete(key),
    query: () => {
      const q: { prefix: string; cursorValue?: string; limitValue: number } = { prefix: '', limitValue: 25 };
      const builder = {
        where: (_p: string, cond: { values: [string] }) => { q.prefix = cond.values[0]; return builder; },
        cursor: (c: string) => { q.cursorValue = c; return builder; },
        limit: (l: number) => { q.limitValue = l; return builder; },
        getMany: async () => {
          calls.push({ op: 'query', prefix: q.prefix, cursor: q.cursorValue, limit: q.limitValue });
          const keys = [...store.keys()].filter(k => k.startsWith(q.prefix)).sort();
          const start = q.cursorValue ? keys.findIndex(k => k > q.cursorValue!) : 0;
          const slice = start < 0 ? [] : keys.slice(start, start + q.limitValue);
          return { results: slice.map(key => ({ key, value: store.get(key) })), nextCursor: start >= 0 && start + q.limitValue < keys.length ? slice.at(-1) : undefined };
        }
      };
      return builder;
    }
  };
  return { kvs, WhereConditions: { beginsWith: (v: string) => ({ condition: 'BEGINS_WITH', values: [v] }) } };
});

const { KvsRepository } = await import('../../src/infra/kvsRepository.js');

beforeEach(() => {
  store.clear();
  calls.length = 0;
});

describe('KvsRepository (Forge KVS adapter)', () => {
  it('creates atomically using FAIL_IF_EXISTS and reports the loser', async () => {
    const repo = new KvsRepository();
    expect(await repo.create('k', { v: 1 })).toBe(true);
    expect(await repo.create('k', { v: 2 })).toBe(false);
    expect(await repo.get('k')).toEqual({ v: 1 });
    expect(calls.filter(c => c.op === 'set').every(c => (c.options as { keyPolicy: string }).keyPolicy === 'FAIL_IF_EXISTS')).toBe(true);
  });

  it('rethrows unrelated storage errors instead of reporting a lost race', async () => {
    const { kvs } = await import('@forge/kvs');
    const original = kvs.set;
    (kvs as { set: unknown }).set = async () => { throw Object.assign(new Error('Internal server error'), { code: 'INTERNAL', responseDetails: { status: 500 } }); };
    try {
      await expect(new KvsRepository().create('x', 1)).rejects.toThrow('Internal server error');
    } finally {
      (kvs as { set: unknown }).set = original;
    }
  });

  it('lists by prefix with cursor pagination and bounded limit', async () => {
    const repo = new KvsRepository();
    for (let i = 0; i < 5; i += 1) await repo.put(`ws:a:item:${i}`, i);
    await repo.put('ws:b:item:0', 99);
    const first = await repo.list<number>('ws:a:item:', { limit: 2 });
    expect(first.entries.map(e => e.value)).toEqual([0, 1]);
    expect(first.nextCursor).not.toBeNull();
    const second = await repo.list<number>('ws:a:item:', { limit: 2, cursor: first.nextCursor });
    expect(second.entries.map(e => e.value)).toEqual([2, 3]);
    const third = await repo.list<number>('ws:a:item:', { limit: 2, cursor: second.nextCursor });
    expect(third.entries.map(e => e.value)).toEqual([4]);
    expect(third.nextCursor).toBeNull();
    expect((await repo.list('ws:a:item:')).entries.every(e => e.key.startsWith('ws:a:'))).toBe(true);
  });

  it('locks are exclusive, expire via TTL, and release frees the key', async () => {
    const repo = new KvsRepository();
    const release = await repo.acquireLock('lock:x', 30);
    expect(release).not.toBeNull();
    expect(await repo.acquireLock('lock:x', 30)).toBeNull();
    const ttlCall = calls.find(c => c.key === 'lock:x');
    expect((ttlCall?.options as { ttl: { value: number; unit: string } }).ttl).toEqual({ value: 30, unit: 'SECONDS' });
    await release!();
    expect(await repo.acquireLock('lock:x', 30)).not.toBeNull();
  });
});
