> Verified headline for the current tree: 20 test files / 299 tests / 0 failures (`npm run check`). Later sections were written at earlier milestones; treat their per-file counts and phase rows as historical, superseded by this note and by CLAUDE.md.
# Test Report

Date: 2026-12-16. Node v24.18.0, npm 11.16.0, Windows. Storage: in-memory repository. Atlassian APIs: scripted fakes. **No real Forge tenant was used.**

## Commands and results

| Command                                                                  | Result                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` (`tsc --noEmit`, strict, `noUncheckedIndexedAccess`) | pass, 0 errors                                                                                                                                                                                                                   |
| `npm run lint` (`eslint .`, `no-explicit-any` as error)                  | pass, 0 problems                                                                                                                                                                                                                 |
| `npm test` (`vitest run`)                                                | **19 files, 278 tests, 0 failed**                                                                                                                                                                                                |
| `npm run build` (`vite build`)                                           | pass; `static/asmpt0` 291 kB JS (84 kB gzip), 8.7 kB CSS                                                                                                                                                                         |
| `npm run check` (all of the above)                                       | pass                                                                                                                                                                                                                             |
| `npx vitest run --coverage` (backend, excluding frontend)                | statements 89.7%, branches 80.0%, functions 92.3%, lines 93.6%                                                                                                                                                                   |
| esbuild bundle of `src/index.ts` loaded with `node`                      | exports `handler`, `eventHandler`, `reconcileHandler` and the 8 Rovo functions                                                                                                                                                   |
| `npm audit`                                                              | 12 advisories (7 moderate, 5 high), all transitive via `@forge/bridge`, none in the shipped bundle. Earlier critical/high advisories in `zod`, `vite`, `vitest` were removed by upgrading to zod 4.6.7, vite 8.4.4, vitest 5.1.2 |

## Tests per file

| File                              | Tests | What it covers                                                                                                                                                                                                                              |
| --------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| unit/domain.test.ts               | 29    | Every lifecycle transition pair, automation limits, assessment rules, role matrix, hashing, sanitising, injection detection, URL safety, redaction, retry/backoff, heuristic discovery                                                      |
| unit/graph.test.ts                | 18    | Chains, branches, cycles, duplicate edges, inactive/unreviewed, inferred, invalid type pairs, context-only, missing endpoints, provenance, depth/node limits and hard caps, multi-path, reproducibility, graph version                      |
| unit/adapters.test.ts             | 17    | Jira/Confluence normalisation, pagination, 429/503 backoff, 403/404, input validation, JQL escaping, permissions, create-once, app probes, event parsing                                                                                    |
| unit/kvsRepository.test.ts        | 4     | Atomic create, non-conflict errors rethrown, prefix cursors, TTL locks                                                                                                                                                                      |
| unit/forge-glue.test.ts           | 9     | `asUser`/`asApp` routing, headers, bodies, resolver wiring, runtime context, flags                                                                                                                                                          |
| unit/manifest.test.ts             | 7     | Handlers exist, references resolve, events/scopes pinned, Rovo verbs, prompt rules                                                                                                                                                          |
| unit/schemas.test.ts              | 6     | JSON schemas validate real persisted records; migrations; newer-schema refusal; API contract names                                                                                                                                          |
| unit/scale.test.ts                | 4     | 2,000-edge traversal bounds and speed, depth cap, 300-record paging, hostile long text                                                                                                                                                      |
| integration/core.test.ts          | 29    | Workspaces, assumptions CRUD/lifecycle/search/pagination, evidence review and auto-challenge, relationships, graph, investigations, dashboard, audit                                                                                        |
| integration/sources.test.ts       | 28    | Connect, sync paging/checkpoints/resume, change detection, rate limits, Confluence sync, access loss and restore, per-viewer masking, events, replays, reconciliation, discovery, candidate decisions                                       |
| integration/interventions.test.ts | 17    | Preview, approval, single execution, concurrency, permission/role recheck, failure semantics, tamper check, demo install/reset/isolation                                                                                                    |
| integration/rovo.test.ts          | 7     | Flag off, grounded output, context identity, content withheld, proposal-only mutation, tool inventory                                                                                                                                       |
| integration/teamworkGraph.test.ts | 14 |
| integration/teamworkGraphGoals.test.ts | 10 | jiraWorkItemGoals query shape, adapter parsing, goal exposure grouping, confirmed vs possible, dismissal, item cap, partial failures, security (flag, role, workspace boundary, IDOR) | ARI build/parse, adapter query shape/errors/empty results, flag and role checks, kind-to-relationship mapping and direction, unmatched objects, proposals only (never verified, excluded from paths), forged selections ignored, audit origin |
| datasets/packs.test.ts | 31 | Thirteen human-authorable scenario packs run end to end (discovery recall, precision and polarity against expectations, stale evidence, lifecycle, exposure paths, injection, masking, trashed pages, revoked access). Writes `datasets/REPORT.md` |
| datasets/loader.test.ts | 6 | Real-site loader planning, label and prefix rules, dry run, refusal without credentials or exact site confirmation, no secret in output |
| unit/discovery-improvements.test.ts | 5 | Stemming, date-sensitive fingerprints, intention and reliance cues, wider polarity cues, a title is not evidence |
| security/security.test.ts         | 17    | IDOR, forged IDs, identity forgery, role matrix, revocation, injection, URLs, logs, errors, secret scan                                                                                                                                     |
| ui/app.test.tsx                   | 9     | Onboarding, refresh persistence, all 9 views by keyboard, axe-core on all views and dialogs, focus trap/Escape/restore, viewer affordances, forbidden state, full review-to-Jira walkthrough through real resolvers, failed execution, demo, edit flows, source diff, help system |

## Defects the tests found and that were fixed during this work

- Fingerprint tokeniser dropped 2-character tokens, so "10 December" and "20 December" statements were treated as duplicates. Digits are now kept.
- Dialog re-ran its focus effect on every render and moved focus to the Close button while typing, which made rationale inputs unusable. Fixed with a stable close ref.
- Empty-state titles used `h3` after `h1`, an axe heading-order violation. Replaced with a non-heading element.
- Prompt-injection flagging only looked at extracted sentences; a source containing instruction-like text elsewhere was not flagged. Any such source now taints all its candidates.
- Duplicate error banner (inside and outside the confirm dialog) on a failed execution.
- `@forge/resolver` default-import interop failed when bundled by esbuild in a `"type": "module"` package; now tolerant of both shapes.

## Not verified by any test here

Real tenant install, `forge lint`, real Jira/Confluence payloads and permissions, real KVS contention and error shapes, real event delivery, Rovo behaviour, screen readers, colour contrast, real responsive devices. See `docs/TENANT_E2E_CHECKLIST.md`.

## Dataset packs: what they found

Running the nine packs through the real services exposed real defects, now fixed:

- Discovery suggested **duplicate** unreviewed evidence for text a reviewer had already captured. It now skips evidence already recorded for the same assumption and source.
- A document **title** was offered as evidence (it is prepended to the text so assumptions can cite it). Bare titles are now skipped.
- The rules missed ordinary wording ("we plan to", "relies on", "committed to", "deferred", "reassigned") and could not connect "renewal" with "renewed". Cues were widened and a light stemmer added.

**Caveat:** those rule changes were made while looking at these same packs, which were drafted by an AI. The scores therefore flatter the rules. The packs become a trustworthy benchmark only after human review (see `datasets/README.md`). Known remaining misses (see `datasets/REPORT.md`): evidence with little word overlap with the assumption ("Scanner rollout is on track", "Both are currently assigned").

## Held-out result (the honest number)

Four packs written before the first run and not tuned against: discovery averaged **recall 40%, precision 67%, polarity accuracy 50%**, versus 91% / 100% / 100% on the nine packs the rules had been adjusted to. Numeric changes (a lead time of 6 weeks becoming 11, 89% becoming 41%) were missed entirely, as were plain dependencies without cue words. Frozen first-run record: `datasets/HELDOUT_FIRST_RUN.md`. The structural outcomes (lifecycle, investigations, exposure paths, safety checks) passed on all four, because they depend on reviewed data, not on extraction.

