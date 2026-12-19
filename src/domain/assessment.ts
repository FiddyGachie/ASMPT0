import type { AssessmentSnapshot, Evidence } from './types';

/**
 * Deterministic assessment of one assumption from its evidence.
 * Rules (GRAPH_ENGINE.md "Assessment rules"):
 * - rejected/superseded evidence is excluded;
 * - unreviewed evidence never affects the state;
 * - any verified contradiction => challenged (mixed support + contradiction stays challenged);
 * - verified support only => supported;
 * - verified evidence that is all stale/access_lost/source_deleted => needs_review, never invalidation;
 * - no verified evidence => unverified (insufficient evidence).
 * Freshness is not truth: stale evidence is reported, not treated as false.
 */
export function assessAssumption(evidence: readonly Evidence[]): AssessmentSnapshot {
  const counts = { verifiedSupport: 0, verifiedContradiction: 0, staleVerified: 0, unreviewed: 0, excluded: 0 };
  const supporting: string[] = [];
  const contradicting: string[] = [];
  let currentVerified = 0;

  for (const item of evidence) {
    if (item.reviewState === 'rejected' || item.reviewState === 'superseded') {
      counts.excluded += 1;
      continue;
    }
    if (item.reviewState === 'unreviewed') {
      counts.unreviewed += 1;
      continue;
    }
    const usable = item.freshnessState === 'current' || item.freshnessState === 'unknown';
    if (!usable) {
      counts.staleVerified += 1;
      // A verified contradiction is preserved even when its source later becomes stale or inaccessible.
      if (item.polarity === 'contradicts') {
        counts.verifiedContradiction += 1;
        contradicting.push(item.id);
      }
      continue;
    }
    currentVerified += 1;
    if (item.polarity === 'supports') {
      counts.verifiedSupport += 1;
      supporting.push(item.id);
    } else if (item.polarity === 'contradicts') {
      counts.verifiedContradiction += 1;
      contradicting.push(item.id);
    }
  }

  const reasons: string[] = [];
  let state: AssessmentSnapshot['state'];
  if (counts.verifiedContradiction > 0) {
    state = 'challenged';
    reasons.push(
      counts.verifiedSupport > 0
        ? 'Verified support and verified contradiction both exist. Both are preserved; the assumption stays challenged.'
        : 'At least one verified item contradicts the assumption.'
    );
  } else if (counts.verifiedSupport > 0) {
    state = 'supported';
    reasons.push('Verified, current evidence supports the assumption. This does not mean the assumption is risk-free.');
  } else if (counts.staleVerified > 0 && currentVerified === 0) {
    state = 'needs_review';
    reasons.push('All verified evidence is stale or its source is inaccessible. Review is required; staleness does not show the assumption is false.');
  } else {
    state = 'unverified';
    reasons.push('Insufficient verified evidence.');
  }
  if (counts.unreviewed > 0) reasons.push(`${counts.unreviewed} unreviewed evidence item(s) are not counted.`);
  if (counts.staleVerified > 0 && state !== 'needs_review') reasons.push(`${counts.staleVerified} verified item(s) are stale or inaccessible and need re-checking.`);

  return { state, reasons, counts, contradictoryEvidenceIds: contradicting, supportingEvidenceIds: supporting };
}

