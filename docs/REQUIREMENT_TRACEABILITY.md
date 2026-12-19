# Requirement Traceability

Status values: **verified (automated)** = covered by tests that pass in this repo against in-memory storage and fake Atlassian APIs. **tenant pending** = also needs the checklist in `docs/TENANT_E2E_CHECKLIST.md`. Nothing is marked fully verified without a real-tenant run where the requirement depends on the platform.

Test files: `U` = tests/unit, `I` = tests/integration, `S` = tests/security, `UI` = tests/ui/app.test.tsx.

## Acceptance criteria (ACCEPTANCE_CRITERIA.md)

| #        | Criterion                                                   | Implementation                                             | Tests                              | Status                                                              |
| -------- | ----------------------------------------------------------- | ---------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------- |
| P1       | PMO user creates workspace, selects Jira/Confluence sources | workspaceService, sourceService (connect), Workspaces view | I core, I sources, UI              | verified (automated); tenant pending                                |
| P2       | Source coverage, access state, last sync visible            | dashboardService, Overview/Workspaces                      | I sources, UI                      | verified (automated)                                                |
| P3       | Testable assumptions                                        | assumptionService, validation.ts                           | I core                             | verified (automated)                                                |
| P4       | Evidence with provenance, default unreviewed                | evidenceService                                            | I core, I sources, U schemas       | verified (automated)                                                |
| P5       | Verify/reject with rationale                                | evidenceService.reviewEvidence                             | I core, S matrix                   | verified (automated)                                                |
| P6       | Deterministic lifecycle                                     | domain/lifecycle.ts, assessment.ts                         | U domain (every transition pair)   | verified (automated)                                                |
| P7       | Relationships typed, with provenance, verified/inferred     | graphService, domain/graph.ts                              | I core, U graph, U schemas         | verified (automated)                                                |
| P8       | Discovery yields candidates, not facts                      | discoveryService, domain/discovery.ts                      | I sources, S injection             | verified (automated); tenant pending                                |
| P9       | Changed evidence creates traceable investigation            | sourceService.syncSource, eventService                     | I sources                          | verified (automated); tenant pending                                |
| P10      | Paths computed deterministically, inspectable edge by edge  | domain/graph.ts, Investigations/Explorer                   | U graph, I core, UI                | verified (automated)                                                |
| P11      | Confirmed vs possible exposure distinguished                | graph.ts impact classes; UI labels                         | U graph, UI                        | verified (automated)                                                |
| P12      | Exact payload preview                                       | interventionService.buildPreview                           | I interventions, UI                | verified (automated)                                                |
| P13      | Permission recheck + idempotency at execution               | interventionService.executeIntervention                    | I interventions                    | verified (automated); tenant pending                                |
| P14      | Audit captures consequential events                         | audit.ts in every mutation                                 | I core, I interventions, I sources | verified (automated)                                                |
| P15      | Demo isolated, labelled, resettable                         | demoService                                                | I interventions (demo), UI         | verified (automated); tenant pending                                |
| T1       | Installs on Jira Cloud                                      | manifest.yml                                               | U manifest (offline only)          | **tenant pending**                                                  |
| T2       | Supported manifest/runtime/scopes                           | manifest.yml, PLATFORM_VALIDATION.md                       | U manifest                         | tenant pending (`forge lint`)                                       |
| T3       | Build/lint/unit/integration/E2E pass                        | `npm run check`                                            | all                                | verified (automated); real E2E pending                              |
| T4       | No secrets in repo/frontend                                 | `.env.example`, scan test                                  | S secrets scan                     | verified (automated)                                                |
| T5       | Cross-workspace and revocation tests                        | access.ts, S tests                                         | S IDOR, role matrix, I sources     | verified (automated)                                                |
| T6       | Job retries / reconciliation                                | retry.ts, eventService.reconcile, http.ts                  | U retry/adapters, I sources        | verified (automated); tenant pending                                |
| T7       | Pagination and traversal bounded                            | paging.ts, graph.ts caps                                   | I core, U scale                    | verified (automated)                                                |
| T8       | Versioned persistence/migrations                            | domain/migrations.ts, schemas/                             | U schemas                          | verified (automated)                                                |
| T9       | Errors never masquerade as zero results                     | UI `Gate`, ErrorBox                                        | UI forbidden test                  | verified (automated)                                                |
| T10      | Logs redacted                                               | text.redact, runtime.forgeLogger                           | S logs                             | verified (automated)                                                |
| D1 to D9 | Demo requirements                                           | demoService, examples/demo-scenario.json                   | I interventions (demo), UI         | verified (automated); tenant pending (Jira issue + audit on tenant) |

## Phase gates (ASMPT0_MASTER.md)

| Gate                                                                                                           | Result                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 1 Installs on dev tenant; page loads; persistence survives refresh; authorization and audit tests pass         | Authorization, audit, persistence-across-render: verified (automated). Install and page load: **tenant pending**                   |
| 2 PMO creates workspace, assumption, evidence, reviews it, adds relationship, sees data after refresh          | verified (automated) (I core, UI first test)                                                                                       |
| 3 Real authorised source records appear; access revocation safe                                                | Behaviour verified against fakes (I sources). **Real API shapes tenant pending**                                                   |
| 4 Real sources yield grounded candidates; changes create traceable updates                                     | verified (automated) with fakes; tenant pending                                                                                    |
| 5 Chains, branches, cycles, duplicates, inactive edges, inferred paths, invalid types, bounds, reproducibility | verified (automated) (U graph, U scale)                                                                                            |
| 6 Authorised user approves preview; Jira action executes once; issue and audit visible                         | verified (automated) with fake Jira (I interventions, UI e2e). **Real Jira tenant pending**                                        |
| 7 Agent grounded, permission-aware, cannot mutate without approval                                             | Tool layer verified (I rovo). **Agent behaviour on a Rovo site pending**                                                           |
| 8 No major accessibility/usability defect                                                                      | axe-core clean on 9 views + dialogs, keyboard and focus tests. Contrast, screen reader, real-device responsive: **manual pending** |
| 9 Repeatable fresh install/demo on dev tenant; no unresolved critical/high security issue                      | Repeatability verified (automated). Tenant run pending                                                                             |

## Master prompt sections 4 and 6

| Requirement                                                                                                                                                                 | Where                                             | Tests                               |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ----------------------------------- |
| Lifecycle: candidate/active/challenged/invalidated/reinstated/retired; transitions in backend; stale-only triggers review not invalidation; invalidate/reinstate human-only | lifecycle.ts, evidenceService.recomputeAssumption | U domain, I core, I sources         |
| Evidence fields, review states, freshness                                                                                                                                   | types.ts, evidenceService                         | U schemas                           |
| Relationship fields; unreviewed never propagate                                                                                                                             | graphService, graph.ts                            | U graph, I core                     |
| Graph: bounded, cycle-safe, policy registry, graph/policy version, truncation metadata                                                                                      | graph.ts                                          | U graph, U scale                    |
| Idempotency: same key + different payload = conflict; state persisted before execution; transient vs permanent errors; non-idempotent writes never retried                  | idempotency.ts, retry.ts, interventionService     | I core, I interventions, U adapters |
| Optimistic concurrency                                                                                                                                                      | ports/repository.updateVersioned                  | I core, I interventions             |
| Unit/integration/security test lists                                                                                                                                        | tests/                                            | see TEST_REPORT.md                  |
| E2E on a real tenant                                                                                                                                                        | **not done**                                      | TENANT_E2E_CHECKLIST.md             |

## Not implemented (explicit)

| Item                       | Reason             |
| -------------------------- | ------------------ |
| Teamwork Graph integration | ADR-0007           |
| MCP server                 | ADR-0007 (stretch) |
| LLM-assisted extraction    | ADR-0005           |

