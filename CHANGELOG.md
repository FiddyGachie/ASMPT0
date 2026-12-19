# Changelog

## 0.2.0 (2026-12-16)

- Rewrote the app in strict TypeScript with domain, service, port and adapter layers.
- Added roles, workspace-scoped storage, idempotency, locks, migrations, audit.
- Added Jira and Confluence adapters, resumable sync, change detection, events, hourly reconciliation.
- Added heuristic discovery, graph engine with policy registry, investigations, approval-gated Jira interventions.
- Added optional Rovo investigator (off by default), synthetic demo, JSON schemas, CI.
- Added 278 automated tests (unit, integration, security, UI with axe-core).
- Not implemented: Teamwork Graph, MCP, LLM extraction. Not yet verified on a real tenant.

## 0.1.0

Scaffold with manual assumptions and evidence (JavaScript).

## Pack 1.0.0

Product, engineering, UX, security, data, graph, ingestion, workflow, Rovo, test, acceptance, deployment and Kiro specifications.

## 5.2.0 (2026-12-19)

Documentation release: consolidated the specification pack into canonical root documents (CLAUDE.md, SPEC.md, IDEA.md, ARCHITECTURE.md, QUICK_START.md), rewrote README.md, updated ASMPT0_MASTER.md additively (canonical map, current state, Teamwork Graph query inventory, dataset pack testing protocol), marked the fourteen superseded pack inputs with consolidation headers, and recorded verified headline figures (20 test files / 299 tests). package.json intentionally remains 0.1.0; the Forge deployment label is 5.2.0.

## 5.3.0 (2026-12-19)

- Added MIT LICENSE.
- Added four real-world cross-industry demo dataset packs (14-software-platform-release, 15-b2b-sales-deal, 16-retail-shipping-delay, 17-financial-product-launch) covering software delivery, B2B sales, retail shipping and financial product launch scenarios.
- Deleted 14 superseded pack stub documents (consolidated into CLAUDE.md, SPEC.md, IDEA.md, ARCHITECTURE.md, QUICK_START.md) and PACK_MANIFEST.json.
- Updated ASMPT0_MASTER.md source document list to reflect the five canonical documents.
- Tests: 20 files / 307 tests / 0 failures.

