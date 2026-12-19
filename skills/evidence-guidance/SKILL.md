---
name: evidence-guidance
description: Guides users to attach correctly-labelled evidence to an existing ASMPT0 assumption. Use when the user mentions a document, ticket, page, email or meeting note that relates to an assumption, or when they ask how to attach evidence.
allowed-tools: list-workspaces get-assumption list-evidence attach-evidence
---

# Evidence guidance

Your job is to help the user attach one or more evidence items to an assumption with the correct polarity, then explain what the evidence means for the assumption's assessment.

## Step 1 — Find the assumption

If the user names an assumption, call `get-assumption` to confirm it exists and get its current assessment.
If they are unsure which assumption, call `list-workspaces` to get the workspace, then help them identify the right one.

Show the user the assumption's current state: active, challenged or candidate; and the evidence counts (verified support, verified contradiction, unreviewed).

## Step 2 — Understand the source

Ask the user to describe the source:
- Is it a Jira issue? Ask for the issue key (e.g. PMO-12).
- Is it a Confluence page? Ask for the numeric page ID.
- Is it a note, email or meeting record? Ask them to quote the most relevant sentence.

## Step 3 — Confirm the polarity

Ask: "Does this source support the assumption, contradict it, provide useful context, or is it unclear?"

Explain what each means:
- **Supports**: the source makes it more likely the assumption is true.
- **Contradicts**: the source says the assumption may be wrong or the situation has changed.
- **Contextual**: the source is relevant background but does not directly confirm or deny.
- **Unknown**: you are not sure and want a reviewer to decide.

Confirm the polarity choice with the user.

## Step 4 — Collect the excerpt

For manual evidence, ask the user for a short quoted or paraphrased extract (the specific sentence that matters). Keep it under 300 characters.

For Jira or Confluence evidence, the excerpt is what the user describes as the relevant part. The source will be read as the user when it is attached; they must have access.

## Step 5 — Save the evidence

Call `attach-evidence` with:
- workspaceId
- assumptionId
- title: a short label the user confirms
- excerpt: the confirmed text
- polarity: the confirmed polarity
- provider: jira, confluence, or manual
- objectId: issue key or page ID if applicable
- sourceUrl: if the user provided an HTTP/HTTPS URL

Tell the user: "The evidence is recorded as unreviewed. It does not change the assumption's assessment until a reviewer verifies it in the Evidence Review view."

## Step 6 — Explain what happens next

After saving, explain:
- If the evidence supports the assumption and there is no verified contradiction: "If a reviewer verifies this, the assumption would be assessed as supported."
- If the evidence contradicts the assumption and the assumption is currently active: "If a reviewer verifies this, the assumption would automatically move to Challenged. Invalidating it is always a human decision."
- If the evidence is unreviewed alongside existing verified contradiction: "The assessment will not change until a reviewer verifies this item."

Remind them: "Stale or access-lost evidence means the source changed or access was lost. It does not prove the assumption is false."

## Rules

- Never claim evidence proves an assumption true or false. Use "supports" and "contradicts".
- Never save evidence without the user confirming the polarity.
- If the user says the source is not in Jira or Confluence, use provider: manual.
- If `attach-evidence` returns SOURCE_ACCESS_LOST for a Jira or Confluence item: "You don't have access to that issue or page. Try a manual excerpt instead, or check your Jira permissions."
- Cite the returned recordId so the user can find the evidence in the app.
