> **Superseded.** This build roadmap was written at the start of development. Phases 0–9 are implemented and deployed. For the current implementation state see `../IMPLEMENTATION_STATUS.md` and `../docs/REQUIREMENT_TRACEABILITY.md`.

# ASMPT0 — Build Roadmap

## Milestone 0 — Foundation (current)

- Forge project page, Custom UI, resolver and installation-scoped storage.
- Assumption create/list and evidence create/list.
- Domain tests for validation and deterministic traversal.

## Milestone 1 — Context ingestion

- Jira issue/project read connector.
- Confluence page read connector.
- Source IDs, canonical URLs, timestamps and minimal excerpts.
- Permission and visibility tests.
- Manual refresh first; scheduled/event-driven ingestion later.

## Milestone 2 — Verification workflow

- Evidence review queue.
- Verify/reject evidence with reviewer identity and timestamp.
- Contradiction handling and stale evidence markers.
- Status transitions derived only from verified evidence and explicit review policy.

## Milestone 3 — Relationship graph

- Add decision, project, milestone and commitment entity types.
- Relationship editor with evidence provenance.
- Verified vs inferred relationship states.
- Graph query and traversal UI with inspectable paths.

## Milestone 4 — Consequence engine

- Recompute affected paths when an assumption or relationship changes.
- Distinguish direct/indirect and verified/inferred impacts.
- Explain why each entity is in the impact set.
- Add deterministic tests for cycles, depth limits, duplicate edges and mixed-confidence paths.

## Milestone 5 — Rovo investigator

- Expose stable, read-only investigation actions first.
- Agent explains source evidence and graph paths with citations.
- Agent cannot invent edges, set verification state or execute mutations.

## Milestone 6 — Intervention centre

- Human approval/rejection workflow.
- Jira action preview and confirmation.
- Idempotent execution and immutable audit trail.

## Milestone 7 — Judge-ready hardening

- Security and permission tests.
- Synthetic multi-project supplier scenario, clearly marked as demo data.
- Reproducible installation and demo script.
- Failure-state demonstrations and operational documentation.
