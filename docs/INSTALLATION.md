# Installation Guide (Jira Cloud development site)

Status: written from the Forge docs and the code; **not yet executed on a tenant** (see `TENANT_E2E_CHECKLIST.md`).

## Prerequisites

- Atlassian Cloud site with Jira (Confluence optional) where you are a site admin.
- Node.js `^22.23.4 || ^24.22.1 || >=26.12.1` (Forge CLI requirement; the build environment had 24.18.0, which is why nothing was deployed from there).
- Forge CLI: `npm i -g @forge/cli`, then `forge login` (an Atlassian API token is requested by the CLI; never put it in this repo).

## Steps

```
npm ci
npm run check            # typecheck, lint, tests, build (static/asmpt0)
forge register           # creates the app; copy the app ID into manifest.yml (app.id)
forge lint
forge deploy -e development
forge install -e development --site <yoursite>.atlassian.net --product jira
```

Open Jira, Apps menu, **ASMPT0**. If you change scopes later, run `forge install --upgrade`.

Optional: enable Teamwork Graph suggestions (Forge Preview) with `forge variables set --environment development ASMPT0_FEATURE_TWG true` and redeploy. A site admin must grant the two `read:graph` scopes when installing or upgrading (`forge install --upgrade`). Without the grant Teamwork Graph returns empty results.

Optional: enable the Rovo agent with `forge variables set --environment development ASMPT0_FEATURE_ROVO true` then redeploy. Requires Rovo on the site.

## Scopes and why

| Scope | Why | Data touched |
|---|---|---|
| `storage:app` | Persist app records | Own records only |
| `read:jira-work` | List projects you can see, read issues of connected projects as you, check create permission, receive issue events | Summary, status, type, due date, updated time, description text (bounded) |
| `write:jira-work` | Create one issue after approval of its exact preview | One issue per approved intervention |
| `read:confluence-content.all` | Read pages of connected spaces as you | Title, version, body text (bounded) |
| `read:confluence-space.summary` | List spaces you can see | Space key and name |
| `read:confluence-content.summary` | Receive page update events | Page ID and space key |
| `read:graph:issue:jira` | Optional Teamwork Graph suggestions: Jira issues related to a synced issue | Related issue ID and title, as you |
| `read:graph:page:confluence` | Optional Teamwork Graph suggestions: pages linked from a synced page | Linked page ID and title, as you |

## Permissions explained

ASMPT0 reads Jira and Confluence **as the person using it**. Anyone who cannot see an issue or page cannot attach it as evidence, cannot run discovery over it, and does not see its cached excerpt. Workspace roles (viewer, contributor, reviewer, approver, admin) are separate and enforced server-side. See ADR-0004 and ADR-0010.

## First use

The **Help guide** (sidebar) explains every concept and workflow, and the **?** buttons beside headings give short in-context explanations.

1. Create a workspace (you become admin).
2. Workspaces > Connect source: pick a Jira project and/or Confluence space. Only these are read.
3. Sync now. Check "Last successful sync".
4. Record assumptions, add evidence, review it.

## Reset

- Demo only: Settings > Reset demo namespace. Removes the synthetic namespace; live workspaces are untouched.
- A live workspace: Settings > Delete workspace (typed confirmation). Export first if you need a copy.

## Uninstall and data

`forge uninstall` removes the installation and its storage per Forge platform behaviour. Use the workspace export before uninstalling if you need the records.

## Troubleshooting

See `docs/OPERATIONS.md`.



