# Security Checklist

Release gates from SECURITY_PRIVACY.md. "Automated" means a test in this repo fails if the control breaks. No certification (SOC 2, ISO, GDPR, HIPAA) is claimed.

| Control | Status | Evidence |
|---|---|---|
| No secrets in repository or bundle | Automated | `tests/security` secret-pattern scan over `src`, `manifest.yml`, `package.json`, `.env.example`; `.env*` ignored by git |
| Cross-workspace IDOR | Automated | 20 record-ID routes called from another workspace all return NOT_FOUND, state unchanged |
| Forged workspace ID / non-member | Automated | 19 routes return NOT_FOUND for a non-member; nonexistent workspace indistinguishable |
| Forged identity or role in payload | Automated | Strict schemas reject `accountId`, `members`, `createdBy`, `approvedBy` |
| Role escalation | Automated | Every mutating route x every lower role returns FORBIDDEN, storage snapshot unchanged |
| Revocation takes effect | Automated | Removed member loses access on next call; demoted approver cannot execute |
| Permission revoked after preview | Automated | Jira `CREATE_ISSUES` re-checked at execution; nothing created, failure audited |
| Approval bypass | Automated | Cannot execute unapproved, rejected, tampered (payload hash) or already-executing interventions; contributors/reviewers cannot approve |
| Duplicate action / replayed event | Automated | Second execute returns the first result; one Jira issue; duplicate event ignored |
| Prompt injection | Automated | Instruction-like source text never creates edges, interventions, approvals or active/verified records; flagged for reviewers; control and bidi characters stripped |
| Malicious URLs | Automated | `javascript:`, `data:`, `vbscript:`, `ftp:`, credentialed URLs rejected; UI renders only http(s) links with `rel="noopener noreferrer"` |
| Injection into Jira/JQL/paths | Automated | Key patterns validated before any request; JQL values escaped; IDs restricted to `[A-Za-z0-9_.:-]` |
| Cached content after access loss | Automated | Withheld for `access_lost`/`source_deleted` and for viewers who cannot see the source |
| Log leakage | Automated | Redaction test; failing-sync logs contain no issue text |
| Error leakage | Automated | Unexpected errors map to INTERNAL_ERROR with reference only |
| Audit for every mutation | Automated (spot) + review | Audit assertions in core, sources and interventions tests; every service mutation calls `audit()` |
| Teamwork Graph suggestions cannot create verified edges | Automated | Proposals are `proposed`/`inferred`, tagged, excluded from traversal until review; forged selections ignored; role, flag and workspace checks |
| Goal exposure reads only Teamwork Graph, never alters ASMPT0 records | Automated | Service writes only an audit event; test verifies no relationships or other records added |
| MCP exposes no mutating tools | Automated + reviewed | manifest test: all MCP tools are GET-only; propose-intervention and intervention.execute are absent |
| Least-privilege scopes | Reviewed | Nine scopes, each documented in INSTALLATION.md; manifest test pins the list |
| Rovo cannot mutate externally | Automated | Only `propose-intervention` exists as a mutating tool and it records `awaiting_approval` only |
| Dependency advisories | **Open, accepted** | 12 transitive advisories via `@forge/bridge`, none in the shipped bundle (see IMPLEMENTATION_STATUS.md) |
| KVS lock/create semantics under real contention | **Unverified** | Tenant checklist step 3 |
| Real-tenant permission tests (Jira issue security, Confluence restrictions) | **Pending** | Tenant checklist steps 6 to 9 |

## Residual risks

- App-level probes (`asApp`) can see that an object exists and its version even if no user currently can. They do not read content.
- A sync user's view is cached as bounded excerpts. Other users are masked per request, but a user with the contributor role who can see the source can create evidence containing its text.
- The workspace member list is visible to every member (account IDs only).

