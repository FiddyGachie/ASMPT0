> **Superseded.** This document has been replaced by the root-level `SPEC.md`. It is retained here as a historical record. For current functional and non-functional requirements see `../SPEC.md`.

# ASMPT0 — Product Specification

## Product

ASMPT0 is an organisational assumption intelligence application for Atlassian Cloud. It helps PMO and Business Transformation teams understand which assumptions support decisions and commitments, what evidence supports or contradicts those assumptions, and which downstream work may be affected when assumptions change.

## Initial customer

- Primary buyer: Head of PMO, Programme Director, Portfolio Director or Transformation Director.
- Primary users: programme managers, project managers, transformation leads and delivery assurance roles.
- Initial category: Atlassian Atlassian Forge application.

## Problem

Organisational assumptions are distributed across plans, decision records, project issues and operational updates. Teams track tasks and risks, but rarely maintain an evidence-backed, continuously reviewable connection between assumptions and the commitments that depend on them.

## MVP scope

1. Jira project page for ASMPT0.
2. Manual creation of assumption records.
3. Manual evidence records attached to assumptions.
4. Provenance fields for creator, source type, timestamp and optional source URL.
5. Explicit evidence polarity: supports, contradicts or contextual.
6. Explicit verification state; no unverified evidence can automatically change an assumption's validity.
7. Deterministic consequence traversal over explicitly supplied relationships (domain module, not yet exposed as a UI workflow).
8. Honest empty states and transparent implementation boundaries.

## Not in MVP

- Automated company-wide crawling.
- LLM-driven automatic invalidation.
- Automatic causal relationship creation.
- Automated Jira issue creation or editing.
- Rovo agent, Teamwork Graph or external data connectors.
- Procurement, Finance or ERP integrations.

## Core domain entities

### Assumption

`id`, `title`, `statement`, `department`, `owner`, `status`, `confidence`, `createdAt`, `updatedAt`, `createdBy`, `evidenceIds`, `relationshipIds`, `source`, `version`.

### Evidence

`id`, `assumptionId`, `title`, `excerpt`, `sourceUrl`, `polarity`, `verification`, `createdAt`, `createdBy`, `sourceType`.

### Relationship (next milestone)

`id`, `fromEntityId`, `toEntityId`, `relationshipType`, `confidenceType` (`verified` or `inferred`), `provenance`, `createdBy`, `createdAt`, `reviewedAt`.

### Consequence (derived, not authoritative source data)

`sourceAssumptionId`, `affectedEntityId`, `impactClass` (`direct` or `indirect`), `relationshipConfidence`, `path`, `computedAt`.

## Product invariants

- Never describe unverified evidence as confirmed.
- Never equate a relationship with causation unless the relationship semantics support it.
- Separate direct and indirect impacts.
- An inferred edge anywhere in a path makes the path inferred.
- Preserve source links and source identifiers wherever available.
- Do not expose content the current user cannot access.
- No external write action without explicit authorisation and approval.
- Make uncertainty visible rather than collapsing it into a single opaque score.

## Acceptance criteria for the current milestone

- User can open ASMPT0 from a Jira project page.
- User can create an assumption with required fields.
- Assumption is persisted across reloads.
- User can add evidence to an assumption.
- Evidence is persisted and listed with polarity and unverified state.
- Dashboard counters are derived from persisted records, not hardcoded values.
- Domain tests cover validation, evidence status derivation, graph traversal and cycle prevention.
