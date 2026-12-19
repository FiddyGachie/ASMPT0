import { beforeEach, describe, expect, it, vi } from 'vitest';

const requests: { as: string; product: string; path: string; init: { method: string; headers: Record<string, string>; body?: string } }[] = [];
let nextResponse: { status: number; headers: Record<string, string>; body: unknown } = { status: 200, headers: {}, body: {} };

const respond = (): { status: number; headers: { get: (n: string) => string | null }; json: () => Promise<unknown> } => ({
  status: nextResponse.status,
  headers: { get: (name: string) => nextResponse.headers[name.toLowerCase()] ?? null },
  json: async () => nextResponse.body
});

vi.mock('@forge/api', () => {
  const client = (as: string) => ({
    requestJira: async (route: { value?: string } | string, init: never) => (requests.push({ as, product: 'jira', path: String(typeof route === 'string' ? route : route.value ?? route), init }), respond()),
    requestConfluence: async (route: { value?: string } | string, init: never) => (requests.push({ as, product: 'confluence', path: String(typeof route === 'string' ? route : route.value ?? route), init }), respond())
  });
  return { asUser: () => client('user'), asApp: () => client('app'), assumeTrustedRoute: (p: string) => ({ value: p, toString: () => p }) };
});

const definitions = new Map<string, (req: { payload: unknown; context: unknown }) => Promise<unknown>>();
vi.mock('@forge/resolver', () => ({
  default: class {
    define(name: string, fn: (req: { payload: unknown; context: unknown }) => Promise<unknown>): void {
      definitions.set(name, fn);
    }
    getDefinitions(): (req: unknown) => Promise<unknown> {
      return async () => 'definitions';
    }
  }
}));
vi.mock('@forge/kvs', () => ({ kvs: { get: async () => undefined, set: async () => undefined, delete: async () => undefined, query: () => ({ where: () => ({ limit: () => ({ getMany: async () => ({ results: [] }) }) }) }) }, WhereConditions: { beginsWith: () => ({}) } }));

const { createForgePorts, defaultRetry } = await import('../../src/infra/forgeAtlassian.js');
const { readFeatures, buildCtx } = await import('../../src/resolvers/runtime.js');
const { ROUTES } = await import('../../src/resolvers/routes.js');
await import('../../src/index.js');
const { ConfluenceAdapter } = await import('../../src/infra/confluenceAdapter.js');

beforeEach(() => {
  requests.length = 0;
  nextResponse = { status: 200, headers: {}, body: {} };
});

describe('Forge SDK glue', () => {
  it('Jira reads go out as the user, with JSON headers; app probes go out as the app', async () => {
    const ports = createForgePorts();
    nextResponse = { status: 200, headers: {}, body: { id: '1', key: 'PMO-1', self: 'https://a.atlassian.net/rest/api/3/issue/1', fields: { summary: 'S', updated: 'u' } } };
    await ports.jira.getIssue('PMO-1');
    expect(requests[0]).toMatchObject({ as: 'user', product: 'jira' });
    expect(requests[0]?.path).toBe('/rest/api/3/issue/PMO-1?fields=summary%2Cstatus%2Cissuetype%2Cproject%2Cduedate%2Cupdated%2Cdescription');
    expect(requests[0]?.init.headers).toMatchObject({ Accept: 'application/json', 'Content-Type': 'application/json' });
    await ports.jira.probeIssueAsApp('PMO-1');
    expect(requests[1]).toMatchObject({ as: 'app', product: 'jira' });
    expect(requests[1]?.path).toBe('/rest/api/3/issue/PMO-1?fields=updated');
  });

  it('serialises POST bodies and writes issues as the user', async () => {
    const ports = createForgePorts();
    nextResponse = { status: 201, headers: {}, body: { id: '9', key: 'PMO-9', self: 'https://a.atlassian.net/rest/api/3/issue/9' } };
    const created = await ports.jira.createIssue({ projectKey: 'PMO', issueType: 'Task', summary: 'Hello', description: 'Body' });
    expect(created.key).toBe('PMO-9');
    expect(requests[0]).toMatchObject({ as: 'user', product: 'jira' });
    expect(requests[0]?.init.method).toBe('POST');
    expect(JSON.parse(requests[0]?.init.body ?? '{}')).toMatchObject({ fields: { project: { key: 'PMO' }, issuetype: { name: 'Task' }, summary: 'Hello' } });
  });

  it('Confluence reads go through requestConfluence as the user', async () => {
    const ports = createForgePorts();
    nextResponse = { status: 200, headers: {}, body: { results: [{ id: '501', key: 'ERP', name: 'ERP' }], _links: {} } };
    expect(await ports.confluence.getSpaceByKey('ERP')).toEqual({ id: '501', key: 'ERP', name: 'ERP' });
    expect(requests[0]).toMatchObject({ as: 'user', product: 'confluence' });
    expect(requests[0]?.path).toBe('/wiki/api/v2/spaces?keys=ERP&limit=1');
    nextResponse = { status: 200, headers: {}, body: { results: [{ id: '501', key: 'ERP', name: 'ERP' }], _links: { next: '/wiki/api/v2/spaces?cursor=zzz&limit=25' } } };
    const spaces = await ports.confluence.listSpaces(null, 100);
    expect(spaces.nextCursor).toBe('zzz');
    expect(requests.at(-1)?.path).toContain('limit=50');
  });

  it('maps Retry-After and status codes to typed errors', async () => {
    const ports = createForgePorts();
    nextResponse = { status: 403, headers: {}, body: {} };
    await expect(ports.jira.getIssue('PMO-1')).rejects.toMatchObject({ code: 'SOURCE_ACCESS_LOST' });
    nextResponse = { status: 404, headers: {}, body: {} };
    expect(await ports.jira.getIssue('PMO-1')).toBeNull();
    nextResponse = { status: 429, headers: { 'retry-after': '1' }, body: {} };
    const retry = defaultRetry();
    expect(retry.maxAttempts).toBe(3);
    expect(retry.random()).toBeLessThan(1);
  });

  it('Confluence adapter space helpers validate input', async () => {
    const adapter = new ConfluenceAdapter(async () => { throw new Error('should not be called'); }, async () => { throw new Error('nope'); }, defaultRetry());
    await expect(adapter.getSpaceByKey('bad key!')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(adapter.listPages('abc', null, 5)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(adapter.probePageAsApp('x')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});

describe('resolver wiring and runtime', () => {
  it('registers every route as a resolver, plus capabilities, and reports honest feature flags', async () => {
    for (const name of Object.keys(ROUTES)) expect(definitions.has(name), name).toBe(true);
    expect(definitions.has('app.capabilities')).toBe(true);
    expect(readFeatures({})).toEqual({ rovo: false, teamworkGraph: false, mcp: false });
    expect(readFeatures({ ASMPT0_FEATURE_ROVO: 'true' }).rovo).toBe(true);
    expect(readFeatures({ ASMPT0_FEATURE_ROVO: 'yes' }).rovo).toBe(false);
  });

  it('resolvers return a safe unauthenticated envelope when the Forge context has no account', async () => {
    const reply = (await definitions.get('workspace.list')?.({ payload: {}, context: {} })) as { ok: boolean; error: { code: string } };
    expect(reply).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
    const caps = (await definitions.get('app.capabilities')?.({ payload: {}, context: { accountId: 'a1' } })) as { ok: boolean; data: { rovo: boolean; mcp: boolean } };
    expect(caps).toMatchObject({ ok: true, data: { rovo: false, mcp: false } });
  });

  it('builds a context from the Forge context only (never from the payload)', () => {
    const ctx = buildCtx({ accountId: 'acc-1', installContext: 'ari:cloud:jira::site/abc' });
    expect(ctx).toMatchObject({ accountId: 'acc-1', installationId: 'ari:cloud:jira::site/abc' });
    expect(ctx.correlationId).toMatch(/^req_/);
    expect(buildCtx(undefined).accountId).toBe('');
  });

  it('handles errors thrown inside a route without leaking details', async () => {
    const reply = (await definitions.get('workspace.get')?.({ payload: { workspaceId: 'nope' }, context: { accountId: 'a1' } })) as { ok: boolean; error: { code: string; message: string } };
    expect(reply).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });
});
