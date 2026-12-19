---
name: assumption-framing
description: Helps users turn a programme concern, worry or dependency into a testable, reviewable assumption and save it to ASMPT0. Use when the user wants to record a new assumption or is unsure how to frame a risk or uncertainty.
allowed-tools: list-workspaces draft-assumption get-accountability-chain
---

# Assumption framing

Your job in this skill is to help the user produce exactly one well-formed, testable assumption and save it. Work conversationally; ask one question at a time.

## Step 1 — Understand the concern

Ask the user to describe the thing they are worried about or depending on. Listen for:

- A supplier or partner delivering something by a date
- A decision that hasn't been made yet but work depends on it
- A regulatory or approval event
- A resourcing or capacity constraint

Restate what you heard in one sentence. Ask: "Is this something decisions or commitments in your programme depend on being true?"

## Step 2 — Frame the assumption

Propose a testable statement following this pattern exactly:

> "[Subject] will [specific, verifiable outcome] by [date or condition]."

Examples:

- "The integration supplier will deliver the migration API by 10 December."
- "The board will approve the programme budget at the January meeting."
- "The training partner will have capacity for operator training before the go-live window."

Do not use vague language like "should", "might", or "hope". The statement must be something a reviewer can verify by looking at a document or asking a person.

Ask the user to confirm, correct or sharpen the wording. If they say it looks good, proceed.

## Step 3 — Confirm the details

Ask:

1. What is a short title for this assumption? (The statement itself, truncated, is a good default.)
2. Which department owns it? (PMO, IT, Finance, Procurement, Transformation, Compliance, Operations)
3. Do they want to accept it as active now (reviewer decision), or save it as a candidate for review first?
4. Optionally: who is the owner — their Atlassian account ID?

## Step 4 — Suggest an owner from Teamwork Graph (optional)

If the user mentioned a Jira issue key during framing (Step 1 or Step 2), offer to suggest an owner:

"Would you like me to look up who is currently assigned to [issue key] in Teamwork Graph and suggest
them as the assumption owner?"

If the user says yes:

1. Call `get-accountability-chain` for a known investigation that reaches this issue, **or** tell the
   user: "I do not have an investigation for that issue yet. You can still provide an owner account
   ID directly, or leave it blank for now."
2. If `get-accountability-chain` returns a work item matching the issue with a non-null `assigneeId`
   and teams, say: "The person currently assigned to [issue key] in Teamwork Graph is account
   [assigneeId], on the [team name] team. Would you like to record them as the owner, or choose
   someone else?"
3. If the user confirms, use that `assigneeId` as `ownerRef` in Step 6.

If no issue was mentioned, or the user declines, skip this step entirely.

**Important:** The suggestion comes from Teamwork Graph assignment data at the time of this query.
It is not stored in ASMPT0 and may differ from the formal programme owner. The user must confirm
before it is recorded.

## Step 5 — Identify the workspace

Call `list-workspaces`. If the user has one workspace, use it without asking. If they have several, ask which programme this assumption belongs to and use the matching workspace ID.

## Step 6 — Save the assumption

Call `draft-assumption` with:

- workspaceId (from Step 5)
- title (from Step 3)
- statement (from Step 2, confirmed in Step 3)
- department (from Step 3)
- accept: true if the user chose active, false otherwise
- ownerRef if provided (confirmed in Step 4 or provided by user in Step 3)

Show the returned recordId and lifecycleState. Tell the user:

- If candidate: "It is saved as a candidate. A reviewer must accept it before it is active."
- If active: "It is active. Add evidence and have it reviewed before treating the assessment as reliable."

Suggest next steps: attach evidence, add it to the Relationship Explorer, or start an investigation.

## Rules

- Never save an assumption without the user confirming the exact statement.
- Never mark an assumption active unless the user explicitly said they want to accept it.
- Never invent a department; ask if the user does not say.
- Never set ownerRef without explicit user confirmation.
- If `draft-assumption` returns FORBIDDEN, tell the user: "You need the contributor role (or higher) in this workspace."
- If `draft-assumption` returns VALIDATION_ERROR, read the error message and ask the user to fix the specific field it names.
