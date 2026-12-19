# ADR-0003: TypeScript strict, ports and services

## Status
Accepted. Replaces the earlier JavaScript scaffold (still in git history).

## Decision
`src/domain` is pure TypeScript with no Forge imports (lifecycle, assessment, graph, discovery, retry, redaction). `src/services` implements use cases against `Ctx` (repository, Atlassian ports, clock, ids, logger). `src/infra` holds Forge SDK adapters. `src/resolvers` only maps resolver names to services and wraps results in the API envelope. Every browser payload is parsed by a strict zod schema (`services/validation.ts`) before use; unknown fields are rejected.

## Consequences
Domain and services are testable without Forge. `strict`, `noUncheckedIndexedAccess` and `no-explicit-any` are enforced by `npm run typecheck` and `npm run lint`.
