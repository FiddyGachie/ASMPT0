# ADR-0009: What "verified" and "inferred" mean for relationships

## Status
Accepted. Resolves an ambiguity in GRAPH_ENGINE.md.

## Decision
A proposed relationship (`reviewState: proposed`) never participates. A reviewer decides: **verified** (confirmed dependency), **inferred** (plausible, accepted into the graph but not verified), or **rejected**. Both verified and inferred edges that are active participate; any path containing an inferred edge is `possible_exposure`. The reviewer's identity, time and rationale are the provenance of the decision; linked evidence IDs are additional provenance, not required. Edges whose policy requires provenance and have neither evidence nor a reviewer are skipped.

## Consequences
Users do not have to invent evidence records for every milestone dependency. Reviewer attestation is auditable.
