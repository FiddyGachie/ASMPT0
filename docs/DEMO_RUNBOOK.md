# Five-Minute Demo Runbook

Uses the isolated synthetic namespace `asmpt0-demo-erp-modernisation-v1`. Every screen shows the banner "SYNTHETIC DEMO DATA, NOT LIVE COMPANY DATA". The challenge state and the impact paths are computed by the same code as live data from `examples/demo-scenario.json`.

## Before (2 minutes, off stage)

1. Settings > Install demo (or the first-run "Install synthetic demo" button).
2. To show the Jira follow-up for real: Workspaces > Connect source > a Jira **development** project. Follow-ups created from the demo get the prefix `[SYNTHETIC DEMO]`.
3. Sign in as a user with the admin role (the installer is admin).

## Script

| Time | Action | Point to make |
|---|---|---|
| 0:00 | Overview | Metrics are computed from records and link to details. One challenged assumption, one open investigation |
| 0:35 | Assumptions > open "Migration API delivery date" | Two verified evidence items: baseline support and the revised supplier date. Both are kept; neither is collapsed into a score |
| 1:10 | Same dialog: assessment and history | Mixed verified evidence = challenged. The system moved it to Challenged automatically; invalidation stays a human decision |
| 1:50 | Investigations > open it | Four confirmed recorded dependencies, one possible exposure (Operations readiness) because one edge is inferred. "Recorded path, not proven causation" |
| 2:50 | Relationship Explorer | Same paths as an accessible table; edge type, verified/inferred, reviewer |
| 3:00 | Rovo (optional, only if enabled) | Ask "Which work is exposed?" The answer cites path IDs; it cannot approve anything |
| 3:40 | Investigation > "Preview as Jira issue" > Record proposal > Interventions | Exact payload preview; nothing in Jira yet |
| 4:00 | Approve, then Execute in Jira | Rationale required; permission re-checked at execution |
| 4:35 | Open in Jira link; Audit Trail | One issue created; audit shows propose, approve, execute with correlation IDs |

## Failure drills (optional)

- Inaccessible source: disconnect a source, show "Access lost" and withheld content.
- Duplicate: click Execute twice quickly; only one issue exists.
- Permission denied: remove create-issue permission for the executing user; execution fails safely with nothing created.

## Reset

Settings > Reset demo namespace. Only the demo namespace is removed. Reinstall for a fresh run.
