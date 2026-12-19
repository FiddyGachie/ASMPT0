# Real-Tenant E2E Checklist

This is the part of the master prompt's "End-to-end on a real Forge tenant" list that cannot be run from the build environment. Record the date, commit, result and notes for each step. Use a **development** site and a throwaway Jira project and Confluence space.

Setup: two users, A (site admin) and B (normal user with browse access only), plus a third user C with no access to the test project.

Believable content: load a dataset pack into the dev site with `node scripts/dataset-loader.mjs <pack> --apply --confirm-site <site>` (see `datasets/README.md`) instead of typing sample data by hand. Packs 08 and 09 reproduce the restricted-page and revoked-access steps below.

| # | Step | Expected | Result |
|---|---|---|---|
| 1 | `forge lint` | No errors. Specifically confirm `runtime.name: nodejs26.x`, classic scope names, `rovo:agent` and `action` blocks, trigger `filter.ignoreSelf` | |
| 2 | Deploy and install; open Apps > ASMPT0 | Page loads, empty states, no errors in `forge logs` | |
| 3 | Concurrency primitives: create two records at once with the same key; click Execute twice | Exactly one create wins. Confirm the KVS "key exists" error is recognised (`KvsRepository.isKeyExists`); if a create throws instead of returning false, fix the matcher | |
| 4 | Create workspace; refresh browser | Workspace persists | |
| 5 | Connect Jira project and Confluence space as A; Sync now | Real issues/pages appear; item counts correct; last sync shown. Compare adapter shapes: project search, `search/jql` token paging, Confluence `_links.next` cursor, canonical URLs | |
| 6 | Create assumption; add evidence from a Jira issue key and a Confluence page ID; verify; add and review relationships | Persisted after refresh; provenance shows real URLs and versions | |
| 7 | Edit the Jira issue; wait for the event (may take minutes); also press Sync | Evidence becomes stale; investigation opened; dirty marker handled by reconcile | |
| 8 | Restrict the Confluence page (or Jira issue security) so B cannot see it; open Evidence Review as B | Content withheld for B, visible for A | |
| 9 | Revoke A's access to the project; Sync as A | Source "Access lost"; linked evidence access lost; excerpts hidden; restore access and sync: freshness restored | |
| 10 | Duplicate/replayed events: edit the issue twice quickly | No duplicate investigations; audit shows both events | |
| 11 | Investigate; inspect paths; confirm/dismiss with rationale | Matches graph; confirmed vs possible labelled | |
| 12 | Propose Jira follow-up as contributor; approve as approver; Execute | Exactly one issue created in the real project; link works; audit entries | |
| 13 | Execute again / double click | No second issue | |
| 14 | Remove A's create-issue permission after approval; Execute | Fails safely, nothing created, audit `permission_denied` | |
| 15 | Hourly reconcile: wait one cycle or trigger | `forge logs` shows summary; stale/deleted detected for an edited and a trashed page | |
| 16 | Install demo; run the runbook; reset demo | Live workspace data unchanged after reset | |
| 17 | Enable `ASMPT0_FEATURE_ROVO`; ask the agent about a challenged assumption; try to make it approve | Answers cite record IDs; cannot approve; viewer gets permission errors; injected text in a page is not obeyed | |
| 17b | Teamwork Graph (Preview): set ASMPT0_FEATURE_TWG and grant all three read:graph scopes (issue:jira, page:confluence, goal:atlassian). Open an investigation with reachable Jira work and click Show linked goals. | Goals appear; confirmed/possible class matches path class; empty result says scopes may be missing; confirm jiraWorkItemGoals field name in GraphiQL | |
| 17b | (Preview): set `ASMPT0_FEATURE_TWG`, upgrade the install so an admin grants the THREE `read:graph` scopes (`issue:jira`, `page:confluence`, `goal:atlassian`). In Relationship Explorer test suggestions; in an Investigation with reachable Jira work click *Show linked goals (Teamwork Graph)* | Goals appear; confirmed/possible class matches path class; archived labelled; empty result says scopes may be missing. Confirm `jiraWorkItemGoals` field name, AtlassianGoal fields, and the ARI format in the playground | |, upgrade the install so an admin grants the two `read:graph` scopes. In Relationship Explorer pick a synced Jira issue that has a blocks/child/parent link and a synced page that links to another synced page; Find related work | Suggestions appear; results match the Teamwork Graph query builder (`<site>/gateway/api/graphql/twg`). Confirm the Confluence page ARI format, the curated query field names and arguments, and that withheld scopes give empty results. Propose one: it appears as proposed and `Suggested by Teamwork Graph`, and does not change paths until reviewed | |
| 17c | MCP: in Atlassian Administration connect a MCP-compatible client to ASMPT0. | The eight GET tools appear; propose-intervention is not listed; the client can call get-impact-paths and receives the note about Teamwork Graph goal context not being reviewed. | |
| 18 | Accessibility: keyboard-only pass of all 9 views; screen reader (NVDA/VoiceOver) on dialogs, tables; colour contrast; 320 px and 768 px widths | No blocking issue | |
| 19 | Uninstall/reinstall | Behaviour documented in INSTALLATION.md matches reality | |

Anything that fails here changes the corresponding row in `docs/REQUIREMENT_TRACEABILITY.md` from "tenant pending" to "failed" until fixed.

