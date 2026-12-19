import axe from 'axe-core';
import { run } from '../../src/resolvers/runtime.js';
import { ROUTES } from '../../src/resolvers/routes.js';
import type { World } from './harness.js';

/** In-process "backend" for the browser bridge: UI -> resolver table -> services -> memory repository. */
export function makeBridge(world: () => World, account: { current: string }): (name: string, payload?: Record<string, unknown>) => Promise<unknown> {
  return async (name, payload = {}) => {
    const ctx = world().as(account.current);
    if (name === 'app.capabilities') return run(ctx, async () => ({ rovo: false, teamworkGraph: world().features.teamworkGraph, mcp: false, accountPresent: true }));
    const route = ROUTES[name];
    if (!route) throw new Error(`unknown resolver ${name}`);
    return run(ctx, () => route(ctx, payload));
  };
}

export async function accessibilityViolations(container: HTMLElement): Promise<string[]> {
  const result = await axe.run(container, {
    // jsdom has no layout engine, so colour contrast cannot be computed here. Contrast is checked by design tokens and in the manual a11y pass.
    rules: { 'color-contrast': { enabled: false }, region: { enabled: false } }
  });
  return result.violations.map(v => `${v.id}: ${v.help} (${v.nodes.map(n => n.target.join(' ')).slice(0, 3).join('; ')})`);
}

