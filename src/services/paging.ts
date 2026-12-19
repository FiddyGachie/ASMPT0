import { clampLimit, type Repository } from '../ports/repository';

const MAX_SCAN_PAGES = 10;

/**
 * Cursor pagination with server-side filtering. Scans at most MAX_SCAN_PAGES storage pages per
 * call so reads stay bounded. The cursor is the last storage key that was examined.
 */
export async function filteredPage<T>(
  repo: Repository,
  prefix: string,
  options: { cursor?: string | null; limit?: number },
  predicate: (value: T) => boolean
): Promise<{ items: T[]; nextCursor: string | null; scanLimited: boolean }> {
  const limit = clampLimit(options.limit);
  const items: T[] = [];
  let cursor = options.cursor ?? null;
  let nextCursor: string | null = null;
  let scanLimited = false;
  for (let page = 0; page < MAX_SCAN_PAGES; page += 1) {
    const result = await repo.list<T>(prefix, { cursor, limit: 100 });
    for (let i = 0; i < result.entries.length; i += 1) {
      const entry = result.entries[i];
      if (!entry) continue;
      if (predicate(entry.value)) items.push(entry.value);
      if (items.length >= limit) {
        // Resume after the last examined key so no record is skipped or repeated.
        const more = i < result.entries.length - 1 || result.nextCursor !== null;
        return { items, nextCursor: more ? entry.key : null, scanLimited: false };
      }
    }
    if (!result.nextCursor) return { items, nextCursor: null, scanLimited: false };
    cursor = result.nextCursor;
    nextCursor = cursor;
  }
  scanLimited = true;
  return { items, nextCursor, scanLimited };
}

