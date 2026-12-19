# ADR-0008: Locks, expected versions and idempotency keys

## Status
Accepted.

## Decision
- Updates read-check-write under a 30 s TTL lock created with `FAIL_IF_EXISTS` and compare `expectedVersion`; a held lock or stale version returns `CONFLICT_VERSION`.
- Idempotency keys are hashed with installation, actor and action; the stored value includes a canonical payload hash. Same key + different payload returns `DUPLICATE_REQUEST`.
- Intervention execution order: authorize, verify status and payload hash, re-check Jira `CREATE_ISSUES` as the executing user, claim idempotency key, persist `executing` under the version lock, call Jira once with no automatic retry, persist the result. A failed call stays `failed`; the claim is kept because the outcome of a write may be unknown. Reconciliation turns stuck `executing` records into `failed` (`JOB_FAILED`) with an audit note to check Jira.
- Product events are deduplicated with an atomic create on a hash of event type, object and timestamp.

## Consequences
Safe against double clicks and concurrent executors in the in-memory model. Real KVS contention is unverified.
