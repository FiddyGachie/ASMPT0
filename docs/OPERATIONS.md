# Operations and Troubleshooting

## Observability

Backend logs are one JSON line each with `correlationId`. Secrets and content keys (`token`, `authorization`, `excerpt`, `body`, `description`, `statement`, `title`, `payload`, `rationale`) are replaced by `[redacted]`. Every error shown in the UI carries a reference (`req_...`). Find it with `forge logs -e development` and match it to an audit event `correlationId`.

## Symptoms

| Symptom | Likely cause | What to do |
|---|---|---|
| Page says "Open ASMPT0 from Jira" | Opened outside Jira, bridge unavailable | Open via Apps > ASMPT0 |
| Everything returns "Not available" | Not a member of the workspace, or workspace deleted | Ask an admin to add your account ID under Workspaces > Members |
| Source health "Access lost" | The syncing user lost Jira/Confluence permission, or the project was archived | Restore access or disconnect. Linked evidence is marked access lost and its content hidden. A later successful sync with unchanged content restores freshness |
| Source health "Degraded", code RATE_LIMITED or SOURCE_UNAVAILABLE | Atlassian throttling or outage | Retry later. Checkpoints are saved per page; the next sync resumes |
| Sync says "More pages remain" | Each run reads up to 4 pages (the function timeout is short) | Run Sync again; it resumes from the checkpoint |
| Evidence "Stale" | Source changed since capture (event, sync or re-check) | Use Re-check source, then re-review. Stale is not "false" |
| Evidence content withheld | You cannot see the source, or access could not be confirmed | Check your Atlassian permission, or retry if Jira was down |
| Intervention "Failed" | Jira rejected or did not answer; permission revoked | It is final. Check Jira for a duplicate before proposing again |
| Intervention stuck "executing" | Function died mid-call | Hourly reconcile marks it failed after 10 minutes; check Jira |
| Rovo agent says disabled | `ASMPT0_FEATURE_ROVO` not true | See INSTALLATION.md |
| `CONFLICT_VERSION` | Someone else changed the record, or a record lock is held (30 s) | Reload and retry |
| Discovery created nothing | No synced items, no cue sentences, or all duplicates | Sync first; see the counts in the discovery notice |

## Scheduled behaviour

- Hourly `reconcile`: up to 5 workspaces per run (cursor persisted), up to 40 linked objects per workspace, metadata-only probes, clears dirty markers, fails stuck jobs and interventions.
- Events and scheduled invocations can be duplicated or missed. Event handling is idempotent; reconciliation and manual sync repair gaps. The UI shows last successful sync, not "real time".

## Limits

1,000 assumptions, 2,000 relationships, 2,000 cached work items, 20 sources per workspace; 100 items per page; traversal depth 6, 2,000 nodes.

## Data handling

Stored: IDs, URLs, versions, bounded excerpts (evidence up to 1,200 characters, work item body up to 1,500), audit events without content. Not stored: full documents, comments, credentials. Export and deletion are in Settings. Deleting a workspace removes its records; a content-free tombstone audit event is kept installation-wide.
