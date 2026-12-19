# ADR-0002: Human approval gates every Jira mutation

## Status
Accepted.

## Decision
ASMPT0 creates an exact intervention preview, requires an explicit approval, rechecks user permissions and the target, persists an idempotency key, then executes once. Proposal and execution are separate operations.

## Consequences
- The app never performs silent Jira mutations.
- Failed execution remains failed; request delivery is not success.
- A duplicate execution returns the existing result rather than creating a second issue.
