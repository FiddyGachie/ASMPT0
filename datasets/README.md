# Dataset packs

Human-authorable test scenarios. Each pack is one folder with a `pack.json`:

| Part | What it is |
|---|---|
| `jira.issues`, `confluence.pages` | The documents, written the way people actually write status updates. Confluence bodies are storage-format HTML. |
| `assumptions`, `graph` | The structure a programme manager would have curated: assumptions, milestones and commitments, and reviewed relationships (verified or inferred). |
| `baselineEvidence` | Evidence a reviewer has already verified, with the polarity a human would assign. |
| `change` | What happens next in the sources (a ticket edited, a new page, a page trashed, access revoked). |
| `reviewerEvidence` | The evidence a reviewer attaches and verifies after the change. |
| `expected` | **The human judgement.** Which assumption sentences and evidence discovery should find, what must go stale, which lifecycle state results, which work is confirmed or only possibly exposed. |
| `thresholds` | Regression floors for recall, precision and polarity accuracy. Set from observed behaviour. They stop the score getting worse; they are not quality targets. |

Packs are **synthetic and clearly labelled**. They live only in tests and in a development site you control. They never go into a customer workspace.

## The packs

| Pack | Tests |
|---|---|
| 01-supplier-delay | The flagship scenario: confirmed vs possible exposure, stale evidence, automatic investigation |
| 02-budget-approval-slip | Finance wording, deferral, hiring and pilot exposure |
| 03-regulatory-deadline | A deadline moves earlier; an unrelated "delayed" ticket must not count |
| 04-resourcing-gap | Natural wording without cue words. Discovery is expected to miss some of it |
| 05-mixed-evidence | Verified support and verified contradiction together stay Challenged |
| 06-quiet-and-noise | Healthy programme; noise must not challenge anything |
| 07-adversarial-content | Prompt injection, hidden Unicode, oversized text; nothing activates or executes |
| 08-restricted-and-deleted | Per-viewer masking, trashed page becomes source-deleted, assumption stays Active |
| 09-access-revoked | Lost access marks evidence access-lost and requires review, not invalidation |

## Held-out packs

Packs 10 to 13 were written and judged **before** their first run, and the extraction rules are not tuned against them. Their first results are frozen in `HELDOUT_FIRST_RUN.md` (rules scored recall 40%, precision 67%, polarity 50%, against 91% / 100% / 100% on the packs the rules were tuned against). Keep adding held-out packs, record each one's first run, and never weaken an expectation to pass.

## Running

```
npm test                       # runs every pack through the real services (in-memory storage, fake Atlassian APIs)
```

The run rewrites `datasets/REPORT.md` with recall, precision and polarity accuracy per pack and a list of where discovery is wrong. Commit that file with your change so the effect of any code change on discovery quality is visible in review.

## Human review (this is what makes a pack valid)

Packs start as `drafted-awaiting-human-review`. They were drafted by an AI, and **the extraction rules were adjusted while looking at these same packs**, so their scores flatter the rules. A pack counts as a benchmark only after a programme professional has:

1. read the documents and confirmed they read like real updates in your organisation;
2. checked every item in `expected` (would you want that sentence surfaced? is that the right polarity? is that work really exposed?);
3. changed anything they disagree with. Disagreement is useful: it becomes a failing test or a better rule.

Then set `status` to `human-reviewed`, and fill in `review.reviewedBy` and `review.reviewedOn` (YYYY-MM-DD). A test refuses `human-reviewed` without both.

Good practice: write new packs **before** looking at the scores, and keep some packs as a held-out set you do not tune against.

## Adding a pack

1. Copy a folder, give it the next number and a short name (`10-your-scenario`).
2. Write the documents first, then the expectations, then run `npm test`.
3. If a check fails, decide whether the code or your expectation is wrong. Do not weaken an expectation just to pass.
4. Anonymise anything real: no names, customers, amounts or internal systems. Real documents do not belong in this repository.

## Loading a pack into a real development site

Use this for the tenant checklist, so you test on believable content instead of the built-in demo.

```
node scripts/dataset-loader.mjs 01-supplier-delay                    # dry run: prints the plan, sends nothing
```

To write, set these in your shell (never in files or chat):

```
$env:ATLASSIAN_SITE      = "yourdevsite.atlassian.net"
$env:ATLASSIAN_EMAIL     = "you@example.com"
$env:ATLASSIAN_API_TOKEN = "<token from https://id.atlassian.com/manage-profile/security/api-tokens>"
$env:DATASET_JIRA_PROJECT      = "REALKEY"    # optional: your real project key
$env:DATASET_CONFLUENCE_SPACE  = "REALSPACE"  # optional: your real space key

node scripts/dataset-loader.mjs 01-supplier-delay --apply --confirm-site yourdevsite.atlassian.net
```

- Everything created is prefixed `[DATASET <pack>]` and labelled `asmpt0-dataset`.
- The real issue keys and page IDs are printed and saved to `datasets/.loaded/<pack>.json` (git-ignored). Use those when you add evidence in ASMPT0.
- Run the **change** step when you are ready to play the scenario's second half: `... --phase change --apply --confirm-site <site>`.
- Clean up with `--cleanup --confirm-site <site>`; it removes only what its own mapping file lists.
- Use a development site. The script refuses to write unless you retype the site name.
- Access-revocation packs need a manual step in Atlassian admin (the script prints it).

Then in ASMPT0: connect the project and space, sync, create the pack's assumptions and relationships by hand (the `assumptions` and `graph` sections list them), add the baseline evidence, run discovery, run the change step, sync, and compare with `expected`.
