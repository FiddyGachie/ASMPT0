import { describe, expect, it } from 'vitest';
import { accountIdFrom, contextShape, siteIdFrom } from '../../src/resolvers/runtime';

describe('Forge invocation identity resolution (UI resolver, Rovo action, MCP tool)', () => {
  it('resolves the account from every documented location, in precedence order', () => {
    expect(accountIdFrom(undefined)).toBe('');
    expect(accountIdFrom({})).toBe('');
    expect(accountIdFrom({ accountId: 'acc-1' })).toBe('acc-1');
    // overrides win (used by the system-context triggers)
    expect(accountIdFrom({ accountId: 'acc-1' }, { accountId: 'system' })).toBe('system');
    // principal as object
    expect(accountIdFrom({ principal: { accountId: 'acc-p' } })).toBe('acc-p');
    expect(accountIdFrom({ principal: { id: 'acc-id' } })).toBe('acc-id');
    // principal as string
    expect(accountIdFrom({ principal: 'acc-str' })).toBe('acc-str');
    // nested context object
    expect(accountIdFrom({ context: { accountId: 'acc-n' } })).toBe('acc-n');
    // principal nested inside context
    expect(accountIdFrom({ context: { principal: { accountId: 'acc-np' } } })).toBe('acc-np');
    // principal present but empty never yields a fake identity
    expect(accountIdFrom({ principal: { accountId: '' } })).toBe('');
    expect(accountIdFrom({ accountId: '' })).toBe('');
  });

  it('reports only key names and booleans about the arriving shape (no identifiers)', () => {
    const shape = contextShape({ accountId: 'acc-1', principal: { accountId: 'acc-1' }, moduleType: 'rovo:mcp' });
    expect(shape).toEqual({ accountId: true, principal: true, nestedContext: false, nestedAccountId: false, cloudId: false, moduleType: true });
    const text = JSON.stringify(shape);
    expect(text).not.toContain('acc-1');
    expect(contextShape(undefined)).toEqual({ context: false });
    expect(contextShape({})).toMatchObject({ accountId: false, principal: false });
  });

  it('keeps resolving the site ID from cloudId or the installContext site ARI', () => {
    expect(siteIdFrom({ cloudId: '0a1b2c3d-1111-2222-3333-444455556666' })).toBe('0a1b2c3d-1111-2222-3333-444455556666');
    expect(siteIdFrom({ installContext: 'ari:cloud:jira::site/0a1b2c3d-1111-2222-3333-444455556666' })).toBe('0a1b2c3d-1111-2222-3333-444455556666');
    expect(siteIdFrom({ cloudId: 'not-an-id' })).toBeNull();
    expect(siteIdFrom(undefined)).toBeNull();
  });
});
