import { AppError } from '../domain/errors';
import type { RetryOptions } from '../domain/retry';
import type { ConfluencePageRecord, ConfluencePort, ConfluenceSpace, PageResult, Visibility } from '../ports/atlassian';
import { asArray, asNumber, asRecord, asString, errorForStatus, plainTextFromStorage, readJson, type Requester } from './http';

const ID_PATTERN = /^\d{1,20}$/;
const SPACE_KEY_PATTERN = /^[A-Za-z0-9~_-]{1,255}$/;

function cursorFrom(data: Record<string, unknown>): string | null {
  const next = asString(asRecord(data._links).next);
  if (!next) return null;
  try {
    return new URL(next, 'https://example.invalid').searchParams.get('cursor');
  } catch {
    return null;
  }
}

export function normalizePage(raw: unknown, base: string): ConfluencePageRecord {
  const page = asRecord(raw);
  const version = asRecord(page.version);
  const body = asRecord(asRecord(page.body).storage);
  const webui = asString(asRecord(page._links).webui);
  return {
    id: asString(page.id),
    title: asString(page.title),
    spaceId: asString(page.spaceId),
    status: asString(page.status, 'current'),
    versionNumber: asNumber(version.number, 0),
    updated: asString(version.createdAt),
    bodyText: plainTextFromStorage(asString(body.value)),
    canonicalUrl: base && webui ? `${base}${webui}` : ''
  };
}

export class ConfluenceAdapter implements ConfluencePort {
  constructor(
    private readonly asUser: Requester,
    private readonly asApp: Requester,
    private readonly retry: RetryOptions
  ) {}

  async listSpaces(cursor: string | null, limit: number): Promise<PageResult<ConfluenceSpace>> {
    const params = new URLSearchParams({ limit: String(Math.min(limit, 50)) });
    if (cursor) params.set('cursor', cursor);
    const data = asRecord(await readJson(this.asUser, 'GET', `/wiki/api/v2/spaces?${params}`, this.retry));
    const items = asArray(data.results).map(r => {
      const s = asRecord(r);
      return { id: asString(s.id), key: asString(s.key), name: asString(s.name) };
    });
    return { items, nextCursor: cursorFrom(data) };
  }

  async getSpaceByKey(key: string): Promise<ConfluenceSpace | null> {
    if (!SPACE_KEY_PATTERN.test(key)) throw new AppError('VALIDATION_ERROR', 'Invalid Confluence space key.');
    const params = new URLSearchParams({ keys: key, limit: '1' });
    const data = await readJson(this.asUser, 'GET', `/wiki/api/v2/spaces?${params}`, this.retry);
    if (data === undefined) return null;
    const first = asRecord(asArray(asRecord(data).results)[0]);
    if (!asString(first.id)) return null;
    return { id: asString(first.id), key: asString(first.key), name: asString(first.name) };
  }

  async listPages(spaceId: string, cursor: string | null, limit: number): Promise<PageResult<ConfluencePageRecord>> {
    if (!ID_PATTERN.test(spaceId)) throw new AppError('VALIDATION_ERROR', 'Invalid Confluence space ID.');
    const params = new URLSearchParams({ limit: String(Math.min(limit, 25)), 'body-format': 'storage', status: 'current', sort: '-modified-date' });
    if (cursor) params.set('cursor', cursor);
    const data = asRecord(await readJson(this.asUser, 'GET', `/wiki/api/v2/spaces/${spaceId}/pages?${params}`, this.retry));
    const base = asString(asRecord(data._links).base);
    return { items: asArray(data.results).map(r => normalizePage(r, base)), nextCursor: cursorFrom(data) };
  }

  async getPage(pageId: string): Promise<ConfluencePageRecord | null> {
    if (!ID_PATTERN.test(pageId)) throw new AppError('VALIDATION_ERROR', 'Invalid Confluence page ID.');
    const data = await readJson(this.asUser, 'GET', `/wiki/api/v2/pages/${pageId}?body-format=storage`, this.retry);
    if (data === undefined) return null;
    return normalizePage(data, asString(asRecord(asRecord(data)._links).base));
  }

  async probePageAsApp(pageId: string): Promise<{ visibility: Visibility; versionNumber: number | null }> {
    if (!ID_PATTERN.test(pageId)) throw new AppError('VALIDATION_ERROR', 'Invalid Confluence page ID.');
    const response = await this.asApp('GET', `/wiki/api/v2/pages/${pageId}`);
    if (response.status === 200) {
      const data = asRecord(await response.json());
      const status = asString(data.status);
      if (status === 'trashed' || status === 'deleted') return { visibility: 'deleted', versionNumber: null };
      return { visibility: 'visible', versionNumber: asNumber(asRecord(data.version).number, 0) };
    }
    if (response.status === 404 || response.status === 403 || response.status === 401) return { visibility: 'forbidden_or_missing', versionNumber: null };
    throw errorForStatus(response.status, response.retryAfterSeconds);
  }
}

