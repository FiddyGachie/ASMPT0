import { AppError } from './errors';
import type { Assumption, AssumptionLifecycle } from './types';

export const LIFECYCLE_TRANSITIONS: Readonly<Record<AssumptionLifecycle, readonly AssumptionLifecycle[]>> = {
  candidate: ['active', 'retired'],
  active: ['challenged', 'invalidated', 'retired'],
  challenged: ['active', 'invalidated', 'retired'],
  invalidated: ['reinstated', 'retired'],
  reinstated: ['active', 'challenged', 'retired'],
  retired: []
};

/** Transitions that deterministic code may apply without a human decision. */
const AUTOMATED: ReadonlySet<string> = new Set(['active->challenged', 'reinstated->challenged']);

export const isAutomatedTransition = (from: AssumptionLifecycle, to: AssumptionLifecycle): boolean => AUTOMATED.has(`${from}->${to}`);

export function transition(
  record: Assumption,
  to: AssumptionLifecycle,
  actor: string,
  rationale: string,
  opts: { automated: boolean; now: string }
): Assumption {
  const allowed = LIFECYCLE_TRANSITIONS[record.lifecycleState];
  if (!allowed || !allowed.includes(to)) {
    throw new AppError('CONFLICT_VERSION', `Lifecycle transition ${record.lifecycleState} to ${to} is not allowed.`);
  }
  if (opts.automated && !isAutomatedTransition(record.lifecycleState, to)) {
    throw new AppError('FORBIDDEN', 'This transition requires a human decision.');
  }
  const text = rationale.trim();
  if (text.length < 8 || text.length > 1000) throw new AppError('VALIDATION_ERROR', 'A rationale of 8 to 1000 characters is required.');
  const version = record.version + 1;
  return {
    ...record,
    lifecycleState: to,
    updatedAt: opts.now,
    version,
    reviewRequired: to === 'challenged' ? true : to === 'active' || to === 'retired' ? false : record.reviewRequired,
    lifecycleHistory: [
      ...record.lifecycleHistory.slice(-199),
      { from: record.lifecycleState, to, actor, rationale: text, at: opts.now, automated: opts.automated, version }
    ]
  };
}

/** Retired records stay auditable but are excluded from active summaries. */
export const isActiveSummaryState = (state: AssumptionLifecycle): boolean => state !== 'retired';

