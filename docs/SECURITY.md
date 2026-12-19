# Security and Privacy Baseline

The working checklist is `SECURITY_CHECKLIST.md` in this folder. The authoritative security contract is in `../CLAUDE.md` (security contract section).

Principles (in force):

- Nine scopes declared in `manifest.yml`; a manifest test pins the list; each scope is justified in `../QUICK_START.md` and `../docs/INSTALLATION.md`.
- Secrets never go in code or ordinary KVS values; the app needs none in source.
- Source content is read as the signed-in user and treated as untrusted, potentially confidential data.
- No logging of content, credentials or tokens; logs are structured and redacted.
- Rovo/MCP tools are read-heavy; write-capable tools only record proposals or candidates — no consequential action executes without explicit human approval.
- Consequential actions need an exact preview, a human approver with the approver role, and an action-time permission recheck.
- An LLM never decides permissions, approves interventions, computes impact paths or authoritatively changes record state.
- Export and deletion are in Settings. No compliance certification is claimed.
