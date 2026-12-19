# ADR-0001: Use Forge KVS behind a repository port

## Status
Accepted (updated).

## Context
The app needs installation-scoped persistence on Forge. KVS offers key lookups, `beginsWith` queries with cursors, TTLs and `FAIL_IF_EXISTS` creates. It has no secondary indexes and no conditional updates on plain keys.

## Decision
Use `@forge/kvs` through `src/ports/repository.ts`. Keys are workspace-prefixed (`ws:{id}:...`) so every list is a bounded prefix query. Lookups needed by events use small link keys (`evsrc:`, `srcidx:`, `evlink:`). A `MemoryRepository` implements the same port for tests.

## Consequences
- Tenant isolation comes from the platform; workspace isolation comes from key prefixes plus authorization in code.
- No full-table scans in request paths. Dashboards read at most 1,001 assumptions, 5,001 evidence items, 501 investigations (see `dashboardService`).
- Per-workspace caps: 1,000 assumptions, 2,000 relationships, 2,000 cached work items, 20 sources.
- Moving to Custom Entity Store or SQL later only needs a new repository implementation.
