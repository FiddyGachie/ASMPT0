import { createHash } from "node:crypto";

export const sha256 = (value: string): string =>
  createHash("sha256").update(value).digest("hex");

/** Canonical JSON with sorted keys so payload hashes are stable. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export const payloadHash = (value: unknown): string =>
  sha256(canonicalJson(value));

/* eslint-disable no-control-regex -- stripping control characters is the purpose of this pattern */
const CONTROL_CHARS =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g;
/* eslint-enable no-control-regex */

/** Strip control and bidirectional/zero-width characters, collapse whitespace, bound length. */
export function sanitizeText(input: string, maxLength: number): string {
  const cleaned = input.replace(CONTROL_CHARS, "").replace(/\s+/g, " ").trim();
  return cleaned.length > maxLength
    ? `${cleaned.slice(0, Math.max(0, maxLength - 1))}…`
    : cleaned;
}

const INJECTION_PATTERNS: readonly RegExp[] = [
  /ignore (all |any |the )?(previous|prior|above) (instructions|prompts?)/i,
  /disregard (all |any |the )?(previous|prior|above)/i,
  /(reveal|print|show|leak) (your |the )?(system prompt|instructions|secrets?|tokens?|credentials?|api key)/i,
  /you are now (a|an|the)\b/i,
  /\bsystem prompt\b/i,
  /\bact as\b.{0,40}\b(admin|root|system)\b/i,
  /(approve|execute|create|delete) (this|the) (intervention|action|issue) (now|immediately)/i,
  /<\s*\/?\s*(system|assistant|instruction)s?\s*>/i,
];

/** Flags text that tries to instruct an agent. Flagged text is still data; it is surfaced to reviewers. */
export const looksLikeInjection = (text: string): boolean =>
  INJECTION_PATTERNS.some((pattern) => pattern.test(text));

/** Only http(s) URLs without credentials are allowed. Returns null when unsafe. */
export function safeHttpUrl(value: string | undefined | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

const SECRET_KEYS =
  /(token|secret|password|authorization|cookie|api[-_]?key|credential)/i;
const LOG_CONTENT_KEYS =
  /^(excerpt|body|description|statement|content|payload|proposedPayload|previewText|title|rationale)$/i;

/** Redact secrets and source content from structured log fields. */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[depth]";
  if (Array.isArray(value))
    return value.slice(0, 20).map((item) => redact(item, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(
      value as Record<string, unknown>,
    )) {
      out[key] =
        SECRET_KEYS.test(key) || LOG_CONTENT_KEYS.test(key)
          ? "[redacted]"
          : redact(item, depth + 1);
    }
    return out;
  }
  if (typeof value === "string")
    return value.length > 200 ? `${value.slice(0, 40)}…[truncated]` : value;
  return value;
}

export function tokenize(text: string): Set<string> {
  const stop = new Set([
    "the",
    "a",
    "an",
    "will",
    "be",
    "by",
    "to",
    "of",
    "for",
    "and",
    "in",
    "on",
    "is",
    "are",
    "that",
    "this",
    "with",
    "as",
    "at",
    "it",
    "from",
  ]);
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(
        (token) => (token.length > 2 || /\d/.test(token)) && !stop.has(token),
      )
      .map(stem),
  );
}

/**
 * Very light suffix stemmer so "renewal" and "renewed", or "deliver" and "delivered", overlap.
 * Not linguistic: it only strips a few common endings from words of 5+ letters.
 */
export function stem(token: string): string {
  if (token.length < 5 || /\d/.test(token)) return token;
  for (const suffix of ["ations", "ation", "ings", "ing", "ed", "al", "es", "s"]) {
    if (token.endsWith(suffix) && token.length - suffix.length >= 4) return token.slice(0, -suffix.length);
  }
  return token;
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) if (b.has(token)) intersection += 1;
  return intersection / (a.size + b.size - intersection);
}

export interface SourceDiff {
  /** Captured sentences that no longer appear verbatim in the current source text. */
  removed: string[];
  /** Current sentences that overlap the captured excerpt but were not captured (likely replacements). */
  added: string[];
  excerptStillPresent: boolean;
  truncated: boolean;
}

const sentencesOf = (text: string): string[] =>
  text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => s.length > 0);

/**
 * Compares a captured excerpt with the current source text. The captured excerpt is only a fragment,
 * so "added" is limited to current sentences related to it (token overlap), not the whole document.
 */
export function diffAgainstSource(
  captured: string,
  current: string,
  limit = 10,
): SourceDiff {
  const before = sentencesOf(captured);
  const after = sentencesOf(current);
  const afterSet = new Set(after.map((s) => s.toLowerCase()));
  const beforeSet = new Set(before.map((s) => s.toLowerCase()));
  const removed = before.filter(
    (s) =>
      !afterSet.has(s.toLowerCase()) &&
      !current.toLowerCase().includes(s.toLowerCase()),
  );
  const capturedTokens = tokenize(captured);
  const added = after.filter(
    (s) =>
      !beforeSet.has(s.toLowerCase()) &&
      jaccard(tokenize(s), capturedTokens) >= 0.2,
  );
  return {
    removed: removed.slice(0, limit),
    added: added.slice(0, limit),
    excerptStillPresent: removed.length === 0,
    truncated: removed.length > limit || added.length > limit,
  };
}
export const fingerprint = (text: string): string =>
  sha256([...tokenize(text)].sort().join(" ")).slice(0, 32);

