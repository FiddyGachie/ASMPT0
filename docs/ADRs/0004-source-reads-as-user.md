# ADR-0004: Read sources as the user; scheduled work uses metadata-only app probes

## Status
Accepted.

## Context
Jira issue security and Confluence page restrictions must never be bypassed. Events and scheduled triggers have no user.

## Decision
- Interactive reads (connect, sync, discovery, evidence creation, evidence re-check, evidence list) use `asUser()`.
- Evidence list re-probes source access for the **viewing** user (batched, 5 at a time) and withholds title and excerpt when the viewer cannot see the source or access cannot be confirmed. This is a response-time mask; it never changes stored freshness.
- Stored freshness becomes `access_lost` only from a user-initiated check or sync that was denied.
- Events and reconciliation use `asApp()` and only read version/updated/existence. They never store content and never conclude access loss (an app probe cannot speak for a user), reporting such objects as "unverifiable".
- Jira returns 404 for both deleted and restricted issues, so those cases are reported as `access_lost` (inaccessible or deleted), not as deleted. Confluence trashed status is the only signal for `source_deleted`.

## Consequences
Syncs depend on the permissions of the person who runs them. Content visible to a sync user is cached as bounded excerpts; the per-viewer mask protects other users. Risk: an app probe reveals that an object exists and its version number to the app, not to users.
