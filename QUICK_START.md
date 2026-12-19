# QUICK_START.md — From clean clone to working demo

A verbose, step-by-step guide. No prior knowledge of ASMPT0 is assumed. Everything here runs on a development Atlassian site you control.

## 1. Prerequisites

- **Node.js** `^22.23.4 || ^24.22.1 || >=26.12.1` (the Forge CLI refuses other versions; check with `node -v`).
- **Forge CLI**: `npm i -g @forge/cli`, then `forge login` with the Atlassian account that owns your development site. The CLI asks for an API token from https://id.atlassian.com/manage-profile/security/api-tokens — never paste tokens into files or chat.
- **An Atlassian Cloud development site** with Jira (Confluence optional) where you are a site admin.
- **Rovo access** on that site if you want the agent features (see step 4). ASMPT0's core works without it.

## 2. Clone, install, verify

```
git clone <your-fork-url> ASMPT0
cd ASMPT0
npm ci
npm run check
```

`npm run check` runs four subcommands in order: `typecheck` (strict TypeScript, no `any`), `lint` (eslint), `test` (vitest), and `build` (Vite production bundle into `static/asmpt0`). Expected result: **20 test files, 299 tests, 0 failures**, then a successful build. If any step fails, stop and fix before deploying — never deploy a red build.

## 3. Register, lint, deploy, install

```
forge register          # creates the app; paste the returned app ID into manifest.yml app.id
forge lint
forge deploy -e development --approve MAJOR_VERSION_RULE
forge install -e development --site <yoursite>.atlassian.net --product jira
```

The install consent screen lists the app's scopes. ASMPT0 requests storage, Jira read/write, Confluence read, and five Teamwork Graph read scopes (`read:graph:issue:jira`, `read:graph:page:confluence`, `read:graph:goal:atlassian`, `read:graph:team:atlassian`, `read:graph:user:atlassian`). Teamwork Graph scopes are read-only organisational-context reads; `write:jira-work` exists solely to create one issue after a person approves its exact preview.

## 4. Post-install administration

1. In **Atlassian Administration** (admin.atlassian.com) select your site → Apps → find ASMPT0 → grant/confirm the Teamwork Graph scopes. A missing scope does not error; Teamwork Graph simply returns empty results.
2. While there, enable **external MCP exposure** if you intend to connect an MCP client; it is off by default.
3. Set the feature flags and redeploy:

```
forge variables set --environment development ASMPT0_FEATURE_ROVO true
forge variables set --environment development ASMPT0_FEATURE_TWG true
forge deploy -e development --approve MAJOR_VERSION_RULE
```

`ASMPT0_FEATURE_ROVO` enables the Rovo action handlers; `ASMPT0_FEATURE_TWG` enables the Teamwork Graph tools (suggestions, goal exposure, accountability chain, focus areas). Variables only take effect after a redeploy.

## 5. First run

Open Jira → **Apps → ASMPT0**. The global page loads with an onboarding card. Create your first workspace (you become its admin), then go to **Workspaces → Connect source**, search for a Jira project you can see, connect it (and a Confluence space if you have one), and press **Sync now**.

What to expect: the source appears with health **Never synced** until the first sync completes, then **Healthy** with an item count and a last-sync timestamp. Each sync reads a few pages and saves a checkpoint; if it says more pages remain, press Sync again — it resumes, it never restarts.

## 6. Record an assumption

Go to **Assumptions → New assumption**. Type, for example:

- Title: `Migration API delivery date`
- Statement: `The integration supplier will deliver the migration API by 10 December.`
- Department: `PMO`

Leave **Accept as active now** unticked to save it as a *candidate* (a reviewer must accept it later), or tick it if you hold the reviewer role. Candidates never appear in exposure calculations.

## 7. Add evidence

In the assumption dialog, use **Add evidence**. Choose source type **Jira issue**, enter an issue key you can see (e.g. `ERP-12`), pick polarity **supports** or **contradicts**, and quote the relevant sentence as the excerpt.

What happens: the issue is read **as you** — if you cannot see it, attachment fails with `SOURCE_ACCESS_LOST`. The evidence is stored **unreviewed**; unreviewed evidence never changes the assumption's assessment.

## 8. Review evidence

Open **Evidence Review**. Each card shows polarity, review state and freshness. Type a rationale (at least 8 characters) and press **Verify**.

What happens: the deterministic assessment recalculates. A verified contradiction moves an active assumption to **Challenged** automatically — it is never invalidated by a machine; invalidation stays a human decision. Both supporting and contradicting evidence remain visible.

## 9. Add relationships

In **Relationship Explorer**, add a node (e.g. milestone `Migration API available`), then **Propose relationship** from your assumption (type `assumption`) to the milestone with type `constrains`. Review the proposal as **verified** (confirmed dependency) or **inferred** (plausible but unverified). Proposed and unreviewed edges never affect paths; context-only types (informs, owned_by, and similar) never carry impact.

## 10. Run an investigation

Go to **Investigations → Start investigation** and pick your assumption. The investigation freezes the assessment and computes impact paths from the recorded graph.

Reading it: **confirmed recorded dependency** means every relationship on the path was verified by a reviewer; **possible exposure** means at least one edge is inferred. Paths are recorded dependencies, not proof of causation. Confirm or dismiss each path with a rationale, then close the investigation.

## 11. Teamwork Graph enrichment

Inside an investigation, press **Show linked goals (Teamwork Graph)** for goal exposure, and use the agent (next step) for the full **accountability chain** — exposed work, accountable teams, goal status and due date. All of this runs as you and is labelled as Teamwork Graph context that was not reviewed inside ASMPT0.

Empty results are ambiguous: it can mean nothing is linked, or that a site admin has not granted the graph scopes. The app says so rather than pretending. For real goal data, create an Atlas goal linked to a Jira issue and an Atlassian team with a member before testing.

## 12. Chat with the Rovo agent

Press **Ask the programme assistant** in the sidebar (or a contextual ✦ button on relevant views). It opens Rovo Chat with the ASMPT0 agent. Try verbatim:

- `I have a concern about a dependency — help me frame it`
- `Walk me through the supplier delay investigation`
- `What should I be worried about this week?`
- `Are we covering our focus areas?`

The agent asks one question at a time, confirms exact wording before saving anything, cites record IDs, and distinguishes verified from inferred. After an investigation walkthrough it volunteers the accountability chain — teams and an off-track goal you did not ask about. It cannot invalidate assumptions or execute anything; it only records proposals you confirm.

## 13. Propose and approve a Jira follow-up

In the conversation (or the investigation dialog) propose a Jira issue: pick a connected project, confirm the summary and description, and let the agent record the proposal after your explicit confirmation. Then open **Interventions**, read the **exact payload preview**, press **Approve** (rationale required) and **Execute in Jira**. Exactly one issue is created in the target project; a second execution attempt is a no-op; a failure stays failed and tells you to check Jira before proposing again. The **Audit Trail** records propose, approve and execute with correlation IDs.

## 14. Install and explore the synthetic demo

Go to **Settings → Synthetic demo → Install demo**. The demo workspace is clearly labelled as synthetic and isolated from live data. It contains four assumptions across every lifecycle state, nine evidence items covering every review and freshness state, twelve relationships in every review/status combination, two computed investigations and one awaiting-approval intervention. Walk every view; then **Reset demo namespace** — only the synthetic namespace is removed.

## 15. Load a dataset pack into a real site

```
node scripts/dataset-loader.mjs 01-supplier-delay                     # dry run: prints the plan only
```

To write, set `ATLASSIAN_SITE`, `ATLASSIAN_EMAIL` and `ATLASSIAN_API_TOKEN` in your shell (never in files), optionally `DATASET_JIRA_PROJECT`/`DATASET_CONFLUENCE_SPACE` for real keys, then:

```
node scripts/dataset-loader.mjs 01-supplier-delay --apply --confirm-site <yoursite>.atlassian.net
```

Everything created is prefixed `[DATASET <pack>]`; the mapping of logical-to-real IDs is saved under `datasets/.loaded/`; `--cleanup` removes only those records. Run the `--phase change` step to play a scenario's second half.

## 16. Run tests locally

`npm run check` is the gate (typecheck → lint → test → build). `npm test` alone runs the 299 tests including the dataset packs, which rewrite `datasets/REPORT.md`. Held-out pack results are frozen in `datasets/HELDOUT_FIRST_RUN.md`; never tune discovery rules against them.

## 17. Troubleshooting

- **Page says open ASMPT0 from Jira**: the Custom UI bridge only works inside Jira.
- **FORBIDDEN**: your workspace role does not allow the action; ask an admin.
- **NOT_FOUND**: you are not a member of that workspace, or the record belongs to another workspace.
- **SOURCE_ACCESS_LOST**: Jira/Confluence denied access; restore permission or disconnect the source — cached excerpts are then withheld.
- **Empty Teamwork Graph results**: either nothing is linked or scopes are ungranted; wait a minute after admin changes.
- **CONFLICT_VERSION**: someone else changed the record; reload and retry.
- **MCP endpoint returns Not Found**: external MCP exposure is not yet enabled in Atlassian Administration.
- **Diagnostics**: the resolver `app.diagnostics` returns safe booleans (identity-shape flags, feature flags, presence flags); the Rovo action `get-diagnostics` additionally returns your accountId, installationId, siteId, features, storage visibility counts and identity shape — useful when a tool call arrives unauthenticated or in the wrong installation partition.

## 18. Where to go next

The in-app **Help guide** (sidebar) explains every concept with contextual ✦ topics. Canonical documents: CLAUDE.md (engineering contracts), SPEC.md (requirements), ARCHITECTURE.md (as-built system), IDEA.md (product story). Operational references: docs/INSTALLATION.md, docs/OPERATIONS.md, docs/DEMO_RUNBOOK.md, docs/PLATFORM_VALIDATION.md, docs/TENANT_E2E_CHECKLIST.md, docs/SECURITY_CHECKLIST.md, docs/REQUIREMENT_TRACEABILITY.md, docs/ADRs/. Dataset authoring and the held-out protocol: datasets/README.md.
