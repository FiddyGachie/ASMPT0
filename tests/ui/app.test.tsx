// @vitest-environment jsdom
import { cleanup, configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SITE_ID, makeWorld, type World } from '../helpers/harness.js';
import { accessibilityViolations, makeBridge } from '../helpers/ui.js';
import { activeAssumption, buildGraph, verifiedEvidence, workspaceWithRoles } from '../helpers/scenario.js';
import { connectSource } from '../../src/services/sourceService.js';
import { installDemo } from '../../src/services/demoService.js';

configure({ asyncUtilTimeout: 8000 });
let world: World;
const account = { current: 'user-admin' };

vi.mock('@forge/bridge', () => ({ invoke: (name: string, payload?: Record<string, unknown>) => bridge(name, payload) }));
let bridge: ReturnType<typeof makeBridge>;

const { App } = await import('../../src/frontend/App.js');

beforeEach(() => {
  world = makeWorld();
  account.current = 'user-admin';
  bridge = makeBridge(() => world, account);
  localStorage.clear();
  window.scrollTo = (): void => undefined;
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
});
afterEach(cleanup);
vi.setConfig({ testTimeout: 60000 });

const nav = (name: string): HTMLElement => within(screen.getByRole('navigation', { name: 'Primary' })).getByRole('button', { name });

describe('onboarding and empty states', () => {
  it('guides a first-time user, creates a workspace, and shows honest empty states (no fake metrics)', async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole('heading', { name: 'Welcome to ASMPT0' });
    await user.type(screen.getByLabelText(/Create your first workspace/), 'ERP Programme');
    await user.click(screen.getByRole('button', { name: 'Create workspace' }));
    await screen.findByRole('heading', { name: 'Overview' });
    expect(await screen.findByText('Nothing recorded yet')).toBeTruthy();
    const tiles = within(screen.getByRole('list', { name: 'Workspace metrics' })).getAllByRole('button');
    expect(tiles.length).toBe(9);
    for (const tile of tiles) expect(tile.getAttribute('aria-label')).toMatch(/: 0\. Open details/);
    expect(screen.getByText('No sources connected')).toBeTruthy();
    expect(screen.getByText('No changes detected')).toBeTruthy();
    // data persisted: a fresh render (page refresh) loads the same workspace
    cleanup();
    render(<App />);
    expect((await screen.findAllByText('ERP Programme')).length).toBeGreaterThan(0);
  });

  it('every navigation view renders without error for an empty workspace and is keyboard reachable', async () => {
    const user = userEvent.setup();
    await workspaceWithRoles(world);
    render(<App />);
    await screen.findByRole('heading', { name: 'Overview' });
    for (const label of ['Workspaces', 'Assumptions', 'Evidence Review', 'Investigations', 'Relationship Explorer', 'Interventions', 'Audit Trail', 'Settings', 'Help guide', 'Overview']) {
      nav(label).focus();
      expect(document.activeElement).toBe(nav(label));
      await user.keyboard('{Enter}');
      await screen.findByRole('heading', { level: 1, name: label });
      await waitFor(() => expect(screen.queryByRole('status', { name: /loading/i })).toBeNull());
      expect(screen.queryByRole('alert')).toBeNull();
    }
  });

  it('has no automated accessibility violations on the main views', async () => {
    const user = userEvent.setup();
    const ws = await workspaceWithRoles(world);
    await activeAssumption(world, ws);
    render(<App />);
    await screen.findByRole('heading', { name: 'Overview' });
    for (const label of ['Overview', 'Workspaces', 'Assumptions', 'Evidence Review', 'Investigations', 'Relationship Explorer', 'Interventions', 'Audit Trail', 'Settings', 'Help guide']) {
      await user.click(nav(label));
      await screen.findByRole('heading', { level: 1, name: label });
      await waitFor(() => expect(document.querySelector('.spinner')).toBeNull());
      expect(await accessibilityViolations(document.body), label).toEqual([]);
    }
  });
});

describe('dialogs: focus, Escape, trap', () => {
  it('opens a dialog, traps Tab, closes on Escape and restores focus to the trigger', async () => {
    const user = userEvent.setup();
    const ws = await workspaceWithRoles(world);
    await activeAssumption(world, ws);
    render(<App />);
    await screen.findByRole('heading', { name: 'Overview' });
    await user.click(nav('Assumptions'));
    const trigger = await screen.findByRole('button', { name: 'New assumption' });
    await user.click(trigger);
    const dialog = await screen.findByRole('dialog', { name: 'New assumption' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.contains(document.activeElement)).toBe(true);
    for (let i = 0; i < 15; i += 1) {
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
    await user.tab({ shift: true });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(await accessibilityViolations(dialog)).toEqual([]);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });
});

describe('role-aware affordances and error states', () => {
  it('a viewer sees no mutation controls and a clear reason', async () => {
    const user = userEvent.setup();
    await workspaceWithRoles(world, { 'user-view': 'viewer' });
    account.current = 'user-view';
    render(<App />);
    await screen.findByRole('heading', { name: 'Overview' });
    await user.click(nav('Assumptions'));
    await screen.findByRole('heading', { level: 1, name: 'Assumptions' });
    expect(screen.queryByRole('button', { name: 'New assumption' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Run discovery' })).toBeNull();
    await user.click(nav('Interventions'));
    expect(await screen.findByText('No interventions')).toBeTruthy();
    await user.click(nav('Settings'));
    expect(await screen.findByText('Export and deletion need the admin role.')).toBeTruthy();
  });

  it('shows forbidden/not-found errors from the backend honestly with a retry, not as empty data', async () => {
    const ws = await workspaceWithRoles(world);
    render(<App />);
    await screen.findByRole('heading', { name: 'Overview' });
    // someone removes the viewer's access server-side while the page is open
    const { setMember } = await import('../../src/services/workspaceService.js');
    await world.repo.put('workspace:ws_x', { ...ws, id: 'ws_x', members: [] });
    const user = userEvent.setup();
    bridge = async (name, payload) => (name === 'assumption.list' ? { ok: false, error: { code: 'FORBIDDEN', message: 'Your workspace role does not allow this action.' }, meta: { requestId: 'req_1' } } : makeBridge(() => world, account)(name, payload));
    await user.click(nav('Assumptions'));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Not permitted/);
    expect(alert.textContent).toMatch(/Reference: req_1/);
    expect(within(alert).getByRole('button', { name: 'Retry' })).toBeTruthy();
    expect(screen.queryByText(/No assumptions recorded/)).toBeNull();
    void setMember;
  });
});

describe('end-to-end through the real resolvers (in-memory storage): review -> challenge -> investigate -> approve -> execute', () => {
  it('walks the supplier-delay path in the UI and creates exactly one Jira issue', async () => {
    const user = userEvent.setup();
    const ws = await workspaceWithRoles(world, { 'user-app': 'approver' });
    await connectSource(world.as('user-admin'), { workspaceId: ws.id, provider: 'jira', containerKey: 'PMO' });
    const a = await activeAssumption(world, ws);
    const support = await verifiedEvidence(world, ws, a.id, 'supports');
    await buildGraph(world, ws, a.id, support.id);
    const { createEvidence } = await import('../../src/services/evidenceService.js');
    await createEvidence(world.as('user-admin'), { workspaceId: ws.id, assumptionId: a.id, title: 'Revised supplier status', excerpt: 'Supplier revises delivery to 20 January.', polarity: 'contradicts' });
    account.current = 'user-admin';

    render(<App />);
    await screen.findByRole('heading', { name: 'Overview' });

    // 1. Evidence Review: verify the contradiction
    await user.click(nav('Evidence Review'));
    const card = (await screen.findByText('Revised supplier status')).closest('section') as HTMLElement;
    await user.type(within(card).getByLabelText(/Review rationale/), 'Confirmed in supplier portal');
    await user.click(within(card).getByRole('button', { name: 'Verify' }));
    await screen.findByText(/moved the assumption to Challenged/);
    expect(screen.getByText(/It was not invalidated/)).toBeTruthy();

    // 2. Investigations: start, inspect distinction between confirmed and possible
    await user.click(nav('Investigations'));
    await screen.findByText('No investigations');
    await user.click(screen.getByRole('button', { name: 'Start investigation' }));
    const startDialog = await screen.findByRole('dialog', { name: 'Start investigation' });
    await user.selectOptions(await within(startDialog).findByLabelText('Assumption'), a.id);
    await user.click(within(startDialog).getByRole('button', { name: 'Start' }));
    const inv = await screen.findByRole('dialog', { name: 'Investigation' });
    await within(inv).findByText(/Assessment at the time of investigation: challenged/);
    const table = within(inv).getByRole('table', { name: /Impact paths/ });
    expect(within(table).getAllByText('Confirmed recorded dependency').length).toBe(2);
    expect(within(table).getAllByText('Possible exposure').length).toBe(1);
    expect(within(inv).getByText(/Neither proves real-world causation/)).toBeTruthy();
    expect(await accessibilityViolations(inv)).toEqual([]);

    // 3. Propose a follow-up: nothing is created yet
    await user.click(within(inv).getAllByRole('button', { name: 'Preview as Jira issue' })[0]!);
    const propose = await screen.findByRole('dialog', { name: 'Propose Jira follow-up' });
    await user.selectOptions(await within(propose).findByLabelText('Target Jira project'), 'PMO');
    await user.click(within(propose).getByRole('button', { name: 'Record proposal' }));
    await within(propose).findByText(/Nothing has been created in Jira/);
    expect(world.jira.created).toHaveLength(0);
    await user.click(within(propose).getByRole('button', { name: 'Go to Interventions' }));

    // 4. Approve with exact preview, then execute behind a confirmation dialog
    const preview = await screen.findByLabelText('Exact payload preview');
    expect(preview.textContent).toMatch(/Target project: PMO/);
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    const approve = await screen.findByRole('dialog', { name: 'Approve intervention' });
    expect(within(approve).getByText(/Target project: PMO/)).toBeTruthy();
    await user.type(within(approve).getByLabelText(/Rationale/), 'Reviewed the exact preview');
    await user.click(within(approve).getByRole('button', { name: 'Confirm approve' }));
    await screen.findByText(/Approved\. Not executed yet\./);
    expect(world.jira.created).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Execute in Jira' }));
    const exec = await screen.findByRole('dialog', { name: 'Execute in Jira' });
    expect(within(exec).getByText(/Your Jira permission is checked again now/)).toBeTruthy();
    await user.click(within(exec).getByRole('button', { name: 'Create issue' }));
    expect(await screen.findByText('Created PMO-100')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open in Jira' }).getAttribute('href')).toBe('https://example.atlassian.net/browse/PMO-100');
    expect(world.jira.created).toHaveLength(1);

    // 5. Audit trail shows the chain with correlation IDs
    await user.click(nav('Audit Trail'));
    const auditTable = await screen.findByRole('table');
    for (const action of ['intervention.proposed', 'intervention.approved', 'intervention.succeeded', 'evidence.verified', 'assumption.auto_challenged']) expect(within(auditTable).getAllByText(action).length).toBeGreaterThan(0);
  });

  it('a failed Jira execution is shown as failed, never as success, and cannot be re-executed', async () => {
    const user = userEvent.setup();
    const ws = await workspaceWithRoles(world);
    await connectSource(world.as('user-admin'), { workspaceId: ws.id, provider: 'jira', containerKey: 'PMO' });
    const a = await activeAssumption(world, ws);
    await verifiedEvidence(world, ws, a.id, 'contradicts');
    const { startInvestigation } = await import('../../src/services/investigationService.js');
    const { investigation } = await startInvestigation(world.as('user-admin'), { workspaceId: ws.id, assumptionId: a.id, idempotencyKey: 'ui' });
    const { proposeIntervention, decideIntervention } = await import('../../src/services/interventionService.js');
    const i = await proposeIntervention(world.as('user-admin'), { workspaceId: ws.id, investigationId: investigation.id, projectKey: 'PMO', issueType: 'Task', summary: 'Follow up supplier slip', description: 'Review dependent milestones.' });
    await decideIntervention(world.as('user-admin'), { workspaceId: ws.id, interventionId: i.id, expectedVersion: i.version, decision: 'approve', rationale: 'Reviewed the preview' });
    const { AppError } = await import('../../src/domain/errors.js');
    world.jira.failCreate = new AppError('SOURCE_UNAVAILABLE', 'down', true);
    render(<App />);
    await screen.findByRole('heading', { name: 'Overview' });
    await user.click(nav('Interventions'));
    await user.click(await screen.findByRole('button', { name: 'Execute in Jira' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Execute in Jira' })).getByRole('button', { name: 'Create issue' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/did not confirm creation/);
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(nav('Overview'));
    await user.click(nav('Interventions'));
    expect(await screen.findByText(/Failed with SOURCE_UNAVAILABLE/)).toBeTruthy();
    expect(screen.queryByText(/Created PMO/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Execute in Jira' })).toBeNull();
    expect(world.jira.created).toHaveLength(0);
  });
});

describe('synthetic demo in the UI (Phase 9)', () => {
  it('installs the labelled demo from onboarding and shows computed (not hardcoded) results', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Install synthetic demo' }));
    await screen.findByRole('heading', { name: 'Overview' });
    expect(screen.getByText(/SYNTHETIC DEMO DATA, NOT LIVE COMPANY DATA\./)).toBeTruthy();
    const tile = (label: string): string => within(screen.getByRole('list', { name: 'Workspace metrics' })).getByRole('button', { name: new RegExp(`^${label}:`) }).getAttribute('aria-label') ?? '';
    await waitFor(() => expect(tile('Challenged assumptions')).toMatch(/: 1\./));
    expect(tile('Open investigations')).toMatch(/: 1\./);
    expect(tile('Work exposed \\(confirmed\\)')).toMatch(/: 4\./);
    expect(tile('Work exposed \\(possible\\)')).toMatch(/: 1\./);
    await user.click(nav('Investigations'));
    await user.click(await screen.findByRole('button', { name: /Migration API delivery date/ }));
    const inv = await screen.findByRole('dialog', { name: 'Investigation' });
    await within(inv).findByRole('table', { name: /Impact paths/ });
    expect(within(within(inv).getByRole('table', { name: /Impact paths/ })).getAllByText('Possible exposure')).toHaveLength(1);
    expect(within(inv).getAllByText('Operations readiness').length).toBeGreaterThan(0);
    void installDemo;
  });
});






describe('edit flows and source diff', () => {
  it('edits workspace details and an assumption with version checks, and shows a stale-source diff', async () => {
    const user = userEvent.setup();
    const ws = await workspaceWithRoles(world);
    const a = await activeAssumption(world, ws);
    world.jira.addIssue('PMO-7', 'Supplier API', 'Supplier will deliver the migration API by 10 December.');
    const { createEvidence } = await import('../../src/services/evidenceService.js');
    await createEvidence(world.as('user-admin'), { workspaceId: ws.id, assumptionId: a.id, title: 'Supplier ticket', excerpt: 'Supplier will deliver the migration API by 10 December.', polarity: 'supports', provider: 'jira', objectId: 'PMO-7' });
    render(<App />);
    await screen.findByRole('heading', { name: 'Overview' });

    await user.click(nav('Workspaces'));
    await user.click(await screen.findByRole('button', { name: 'Edit details' }));
    const name = screen.getByLabelText('Name');
    await user.clear(name);
    await user.type(name, 'ERP Programme (renamed)');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findAllByText('ERP Programme (renamed)')).length).toBeGreaterThan(0);

    await user.click(nav('Assumptions'));
    await user.click(await screen.findByRole('button', { name: 'Migration API delivery date' }));
    const detail = await screen.findByRole('dialog', { name: 'Assumption detail' });
    await user.click(await within(detail).findByRole('button', { name: 'Edit assumption' }));
    const edit = await screen.findByRole('dialog', { name: 'Edit assumption' });
    const title = within(edit).getByLabelText('Title');
    await user.clear(title);
    await user.type(title, 'Migration API delivery date v2');
    await user.click(within(edit).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit assumption' })).toBeNull());
    await within(await screen.findByRole('dialog', { name: 'Assumption detail' })).findByText('Migration API delivery date v2');

    world.jira.addIssue('PMO-7', 'Supplier API', 'Supplier will deliver the migration API by 20 January.', '2026-01-20T10:00:00.000+0000');
    await user.keyboard('{Escape}');
    await user.click(nav('Evidence Review'));
    await user.click(await screen.findByRole('tab', { name: 'All' }));
    await user.click(await screen.findByRole('button', { name: 'Show source diff' }));
    const region = await screen.findByRole('region', { name: 'Source diff' });
    expect(within(region).getByText(/no longer appears verbatim/)).toBeTruthy();
    expect(region.textContent).toContain('10 December');
    expect(region.textContent).toContain('20 January');
    expect(await accessibilityViolations(region)).toEqual([]);
  });
});

describe('help system', () => {
  it('contextual help opens by keyboard, explains the concept, closes on Escape, and links to the guide section', async () => {
    const user = userEvent.setup();
    await workspaceWithRoles(world);
    render(<App />);
    await screen.findByRole('heading', { name: 'Overview' });
    await user.click(nav('Assumptions'));
    await screen.findByRole('heading', { level: 1, name: /Assumptions/ });
    const tip = (await screen.findAllByRole('button', { name: 'Help: Assumptions' }))[0]!;
    tip.focus();
    expect(tip.getAttribute('aria-expanded')).toBe('false');
    await user.keyboard('{Enter}');
    expect(tip.getAttribute('aria-expanded')).toBe('true');
    const note = await screen.findByRole('note');
    expect(note.textContent).toMatch(/testable statement/);
    expect(await accessibilityViolations(document.body)).toEqual([]);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('note')).toBeNull();
    expect(tip.getAttribute('aria-expanded')).toBe('false');
    await user.click(tip);
    await user.click(within(await screen.findByRole('note')).getByRole('button', { name: 'Read the full guide' }));
    await screen.findByRole('heading', { level: 1, name: 'Help guide' });
    expect(await screen.findByRole('heading', { level: 2, name: 'Assumption lifecycle' })).toBeTruthy();
  });

  it('the guide is searchable, covers every workflow topic, works without a workspace, and has no accessibility violations', async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole('heading', { name: 'Welcome to ASMPT0' });
    await user.click(nav('Help guide'));
    await screen.findByRole('heading', { level: 1, name: 'Help guide' });
    for (const title of ['Getting started', 'Roles', 'Sources and sync', 'Assumption lifecycle', 'Evidence, review and freshness', 'Discovery', 'Relationships', 'Paths: confirmed vs possible', 'Investigations', 'Interventions (Jira follow-ups)', 'Audit trail', 'Settings, export and deletion', 'Synthetic demo', 'Troubleshooting', 'Glossary']) {
      expect(screen.getByRole('heading', { level: 2, name: title }), title).toBeTruthy();
    }
    expect(await accessibilityViolations(document.body)).toEqual([]);
    await user.type(screen.getByRole('searchbox', { name: 'Search help' }), 'approver');
    expect(screen.getByRole('heading', { level: 2, name: 'Roles' })).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 2, name: 'Glossary' })).toBeNull();
    await user.clear(screen.getByRole('searchbox', { name: 'Search help' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search help' }), 'zzzzqq');
    expect(await screen.findByText(/No help topic matches/)).toBeTruthy();
  });

  it('shows help beside the confirmed-versus-possible distinction and the Jira preview', async () => {
    const user = userEvent.setup();
    const ws = await workspaceWithRoles(world);
    await activeAssumption(world, ws);
    render(<App />);
    await screen.findByRole('heading', { name: 'Overview' });
    await user.click(nav('Relationship Explorer'));
    await user.click((await screen.findAllByRole('button', { name: 'Help: Confirmed vs possible' }))[0]!);
    expect((await screen.findByRole('note')).textContent).toMatch(/does not prove causation/);
  });
});


describe('Teamwork Graph suggestions in the UI', () => {
  async function seeded() {
    const ws = await workspaceWithRoles(world);
    const { connectSource, syncSource } = await import('../../src/services/sourceService');
    const src = await connectSource(world.as('user-admin'), { workspaceId: ws.id, provider: 'jira', containerKey: 'PMO' });
    world.jira.addIssue('PMO-1', 'Migration API', 'body', '2026-01-01T10:00:00.000+0000').id = '101';
    world.jira.addIssue('PMO-2', 'Finance load', 'body', '2026-01-02T10:00:00.000+0000').id = '102';
    await syncSource(world.as('user-admin'), { workspaceId: ws.id, sourceId: src.id, idempotencyKey: 's' });
    return ws;
  }

  it('is hidden when the integration is off', async () => {
    const user = userEvent.setup();
    await seeded();
    render(<App />);
    await screen.findByRole('heading', { name: 'Overview' });
    await user.click(nav('Relationship Explorer'));
    await screen.findByRole('heading', { level: 1, name: 'Relationship Explorer' });
    expect(screen.queryByRole('heading', { name: /Suggestions from Teamwork Graph/ })).toBeNull();
    await user.click(nav('Settings'));
    expect(await screen.findByText(/Disabled\. Set the ASMPT0_FEATURE_TWG/)).toBeTruthy();
  });

  it('finds related work, proposes selected suggestions only as unverified proposals, and labels them', async () => {
    const user = userEvent.setup();
    world.features.teamworkGraph = true;
    await seeded();
    world.twg.hierarchy = {
      BLOCKS: { items: [{ ari: `ari:cloud:jira:${SITE_ID}:issue/102`, title: 'Finance load' }, { ari: `ari:cloud:jira:${SITE_ID}:issue/999`, title: 'Not synced' }], hasMore: false }
    };
    render(<App />);
    await screen.findByRole('heading', { name: 'Overview' });
    await user.click(nav('Relationship Explorer'));
    const card = (await screen.findByRole('heading', { name: /Suggestions from Teamwork Graph/ })).closest('section') as HTMLElement;
    await user.selectOptions(await within(card).findByLabelText(/Synced item/), 'PMO-1');
    await user.click(within(card).getByRole('button', { name: 'Find related work' }));
    const table = await within(card).findByRole('table', { name: /Suggested relationships/ });
    expect(within(table).getByText(/Not yet proposed/)).toBeTruthy();
    expect(within(card).getByText(/1 related object\(s\) not usable/)).toBeTruthy();
    expect(card.textContent).toMatch(/Only objects from sources already synced/);
    expect(await accessibilityViolations(card)).toEqual([]);

    await user.click(within(table).getByRole('checkbox', { name: /Select blocks from PMO-1 to PMO-2/ }));
    await user.click(within(card).getByRole('button', { name: 'Propose 1 selected' }));
    expect(await within(card).findByText(/1 proposal\(s\) recorded, 0 skipped\. Nothing is verified/)).toBeTruthy();

    const list = (await screen.findByRole('heading', { name: /^Relationships/ })).closest('section') as HTMLElement;
    expect(await within(list).findByText('Suggested by Teamwork Graph')).toBeTruthy();
    expect(within(list).getByText('proposed')).toBeTruthy();
    expect(within(card).getByText('Already recorded')).toBeTruthy();

    await user.click(nav('Settings'));
    expect(await screen.findByRole('cell', { name: /Enabled\./ })).toBeTruthy();
  });

  it('shows an honest error when Teamwork Graph is unavailable', async () => {
    const user = userEvent.setup();
    world.features.teamworkGraph = true;
    await seeded();
    const { AppError } = await import('../../src/domain/errors');
    world.twg.error = new AppError('SOURCE_UNAVAILABLE', 'Teamwork Graph returned an error. It may not be enabled for this site, or its scopes were not granted.');
    render(<App />);
    await screen.findByRole('heading', { name: 'Overview' });
    await user.click(nav('Relationship Explorer'));
    const card = (await screen.findByRole('heading', { name: /Suggestions from Teamwork Graph/ })).closest('section') as HTMLElement;
    await user.selectOptions(await within(card).findByLabelText(/Synced item/), 'PMO-1');
    await user.click(within(card).getByRole('button', { name: 'Find related work' }));
    const alert = await within(card).findByRole('alert');
    expect(alert.textContent).toMatch(/scopes were not granted/);
    expect(within(card).queryByRole('table')).toBeNull();
  });
});

