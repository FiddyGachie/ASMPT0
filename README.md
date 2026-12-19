# ASMPT0 — Organisational Assumption Intelligence for Atlassian

ASMPT0 records the testable assumptions behind programme decisions, attaches evidence with provenance, and detects when changed evidence challenges an assumption — then shows exactly which work, teams and goals are exposed. Its differentiator is **Assumption Consequence Propagation**: evidence decides whether an assumption holds, a deterministic graph decides what it constrains, and Teamwork Graph decides who is accountable and which goal is at stake.

**State:** deployed to development (Forge version 5.2.0; `package.json` remains 0.1.0), verified by 299 automated tests across 20 files, with a live Rovo + MCP + Teamwork Graph integration on an Atlassian development site.

## Quick start

See **QUICK_START.md** for the verbose walkthrough. In short:

```
npm ci && npm run check
forge register && forge lint
forge deploy -e development --approve MAJOR_VERSION_RULE
forge install -e development --site <yoursite>.atlassian.net --product jira
```

## What is inside

- **Agent surface:** 1 Rovo agent, 5 Rovo skills, 1 MCP server exposing 12 read-only tools, 17 Rovo actions (12 GET + 5 proposal-only CREATE), agent prompt as resource, agentConnector stub documented.
- **Teamwork Graph:** six curated queries (work-item goals, work-item hierarchy, linked pages, user teams, goal by ARI, focus-area children) under five read-only graph scopes, all labelled `teamwork_graph` in output.
- **Core product:** workspace roles, assumption lifecycle, evidence review and freshness, bounded sync and reconciliation, discovery candidates, deterministic graph engine, investigations, approval-gated Jira interventions, append-only audit, isolated synthetic demo.
- **Dataset packs:** thirteen scenario packs run as tests (four held out) plus a real-site loader script.

## Key directories

| Path                         | Contents                                                 |
| ---------------------------- | -------------------------------------------------------- |
| `src/domain`                 | pure lifecycle, assessment, graph, discovery, migrations |
| `src/services`               | use cases, authorization, audit, idempotency             |
| `src/infra`                  | KVS repository, Jira/Confluence/Teamwork Graph adapters  |
| `src/frontend`               | nine views, Help guide, Rovo chat entry points           |
| `skills/`, `resources/agent` | five skill playbooks, agent prompt resource              |
| `datasets/`, `scripts/`      | scenario packs, loader, held-out protocol                |
| `docs/`                      | ADRs, platform validation, checklists, runbooks          |

## Documents

CLAUDE.md (engineering contracts), SPEC.md (requirements), ARCHITECTURE.md (as-built system), IDEA.md (product story), QUICK_START.md (running it), ASMPT0_MASTER.md (build directive). Operational docs live under `docs/` and are linked from the canonical files.

## Honest limitations

Rule-based discovery scored recall 40% / precision 67% / polarity 50% on held-out packs (it is a candidate finder, not a reliable extractor; numeric changes are largely invisible to it). Some Teamwork Graph field shapes are defensively parsed but tenant-unverified. KVS lock contention under real storage is unverified. No compliance certification is claimed.

## Deploy

```
forge deploy -e development --approve MAJOR_VERSION_RULE
```
