import type { EvidencePolarity } from './types';
import { fingerprint, jaccard, looksLikeInjection, sanitizeText, tokenize } from './text';

/**
 * Deterministic heuristic extraction (method "heuristic_v1"). This is not an LLM. Its output is a
 * set of candidates with exact excerpts and locators; nothing here creates active assumptions,
 * verified evidence or verified edges.
 */

const ASSUMPTION_CUES: readonly RegExp[] = [
  /\bassum(e|es|ed|ing|ption)\b/i,
  /\b(is|are) expected to\b/i,
  /\bwill (be )?(delivered|available|completed|approved|signed|released|ready)\b/i,
  /\b(depends? on|dependent on|subject to|provided that|contingent on)\b/i,
  /\bwe (expect|anticipate|rely on|plan to|intend to|aim to|hope to)\b/i,
  /\b(relies|rely|relying) on\b/i
];

const CONTRADICT_CUES: readonly RegExp[] = [
  /\b(delay(ed|s)?|slip(s|ped|page)?|postpone(d|s)?|pushed (back|out)|no longer|cancel(l)?ed|will not|won't|unable to|revised? (to|date)|rescheduled)\b/i,
  /\b(blocked|at risk|behind schedule|missed|deferred|reassigned|brought forward|on hold|cannot|no funding)\b/i
];

const SUPPORT_CUES: readonly RegExp[] = [
  /\b(on track|confirmed|agreed|completed|delivered|signed off|approved|on schedule|ahead of schedule|committed to|funded)\b/i
];

export interface SourceText {
  provider: 'jira' | 'confluence';
  objectId: string;
  title: string;
  text: string;
  version: string | null;
  canonicalUrl: string;
}

export interface AssumptionCandidate {
  kind: 'assumption';
  fingerprint: string;
  statement: string;
  excerpt: string;
  locator: string;
  source: SourceText;
  suspectedInjection: boolean;
}

export interface EvidenceCandidate {
  kind: 'evidence';
  assumptionId: string;
  fingerprint: string;
  excerpt: string;
  locator: string;
  polarity: EvidencePolarity;
  overlap: number;
  source: SourceText;
  suspectedInjection: boolean;
}

export const MAX_SENTENCES_PER_SOURCE = 200;
export const MAX_SENTENCE_LENGTH = 400;
export const MIN_OVERLAP = 0.2;

export function splitSentences(text: string): { sentence: string; locator: string }[] {
  const out: { sentence: string; locator: string }[] = [];
  const normalized = text.replace(/\r/g, '');
  let offset = 0;
  for (const raw of normalized.split(/(?<=[.!?])\s+|\n+/)) {
    const start = normalized.indexOf(raw, offset);
    offset = start >= 0 ? start + raw.length : offset;
    const sentence = sanitizeText(raw, MAX_SENTENCE_LENGTH);
    if (sentence.length < 20) continue;
    out.push({ sentence, locator: `chars:${Math.max(0, start)}-${Math.max(0, start) + raw.length}` });
    if (out.length >= MAX_SENTENCES_PER_SOURCE) break;
  }
  return out;
}

export function classifyPolarity(sentence: string): EvidencePolarity {
  const contradicts = CONTRADICT_CUES.some(re => re.test(sentence));
  const supports = SUPPORT_CUES.some(re => re.test(sentence));
  if (contradicts && supports) return 'unknown'; // ambiguous; a reviewer decides
  if (contradicts) return 'contradicts';
  if (supports) return 'supports';
  return 'contextual';
}

export function extractAssumptionCandidates(source: SourceText): AssumptionCandidate[] {
  const out: AssumptionCandidate[] = [];
  for (const { sentence, locator } of splitSentences(source.text)) {
    if (!ASSUMPTION_CUES.some(re => re.test(sentence))) continue;
    out.push({
      kind: 'assumption',
      fingerprint: fingerprint(sentence),
      statement: sentence,
      excerpt: sentence,
      locator,
      source,
      suspectedInjection: looksLikeInjection(sentence)
    });
  }
  return out;
}

export function extractEvidenceCandidates(
  source: SourceText,
  assumptions: readonly { id: string; statement: string; title: string }[]
): EvidenceCandidate[] {
  const out: EvidenceCandidate[] = [];
  const prepared = assumptions.map(a => ({ a, tokens: tokenize(`${a.title} ${a.statement}`) }));
  const titleKey = source.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  for (const { sentence, locator } of splitSentences(source.text)) {
    // The title is prepended to the text so assumptions can cite it, but a bare title is not evidence.
    if (sentence.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() === titleKey) continue;
    const tokens = tokenize(sentence);
    for (const { a, tokens: assumptionTokens } of prepared) {
      const overlap = jaccard(tokens, assumptionTokens);
      if (overlap < MIN_OVERLAP) continue;
      out.push({
        kind: 'evidence',
        assumptionId: a.id,
        fingerprint: fingerprint(`${a.id}:${source.objectId}:${sentence}`),
        excerpt: sentence,
        locator,
        polarity: classifyPolarity(sentence),
        overlap: Math.round(overlap * 100) / 100,
        source,
        suspectedInjection: looksLikeInjection(sentence)
      });
    }
  }
  return out;
}



