# ADR-0007: Teamwork Graph is an optional, flagged suggestion source; MCP is not implemented

## Status
Accepted. Supersedes the first version of this ADR, which deferred Teamwork Graph entirely.

## Context
The Teamwork Graph API is Forge **Preview**: GraphQL, read-only, and always as the signed-in user, with per-object-type scopes (`read:graph:issue:jira`, `read:graph:page:confluence`). Its curated queries need no registration step. The challenge this app targets is about using that organisational context.

## Decision
Use two **curated queries** from the Teamwork Graph catalog, called server-side with `api.asUser().requestTeamworkGraph`:
- `jiraWorkItemHierarchy` (kinds BLOCKS, BLOCKED_BY, CHILD, PARENT) for a synced Jira issue;
- `confluencePageLinkedConfluencePages` for a synced Confluence page.

Results are mapped to relationship **proposals** by `domain/twg.ts`: BLOCKS/BLOCKED_BY to `blocks`, CHILD/PARENT to `contributes_to`, page links to a new context-only `references` type. Only objects that are also synced work items of the workspace (matched by Jira issue ID / page ID) can become relationships; everything else is shown as unusable.

Guardrails:
- Off by default (`ASMPT0_FEATURE_TWG=true` enables it). The core product never depends on it.
- Proposals are `reviewState: proposed`, `verificationClass: inferred`, `suggestedVia: teamwork_graph`. They do not take part in traversal until a reviewer decides, and the UI, audit trail and rationale label their origin.
- The server re-derives suggestions itself when proposing, so a forged selection is ignored.
- Requires the `contribute` role. Reads run as the user; Atlassian filters results by their permissions.
- Missing scopes produce empty results, not errors (platform behaviour). The UI says so instead of claiming "no relationships".

## Teamwork Graph goals (added)

The curated query `jiraWorkItemGoals` (scope: `read:graph:goal:atlassian`) is called on demand from the Investigation view to show which organisational goals are linked to Jira work the investigation's paths reach. Nothing is stored. The goal-link class (confirmed/possible) is taken from the recorded dependency path to the work item, not from a Teamwork Graph relationship that was not reviewed in ASMPT0. Dismissed paths are excluded.

## MCP (added)

A `rovo:mcp` module (Forge Preview) exposes all eight existing read-only actions as tools. `propose-intervention` is listed on the agent but not in the MCP tools list; there is no write path for external clients. The module requires `app.rovo` metadata (tag, description, keywords) which was added to the manifest. External exposure is off by default; a site admin turns it on per installation in Atlassian Administration.

## Teamwork Graph goal exposure (added)

Curated query `jiraWorkItemGoals` on demand from the Investigation view. Nothing stored. Goal-link class taken from the recorded dependency path, not from an unreviewed Teamwork Graph relationship.

## MCP (added)

rovo:mcp module. All eight tools are GET-only. app.rovo metadata added. External exposure off by default.

## Not done
- MCP server (stretch).
- Cypher/persisted queries, goals/teams/people graph objects, and write paths (the API is read-only).
- Verified behaviour on a Preview-enabled site: the query shapes follow the published catalog and tutorial but have only run against test doubles.

## Consequences
Adds two scopes that site admins must grant. Preview APIs can change; the adapter isolates the query text and parsing in one file.
