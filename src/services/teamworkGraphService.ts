import { AppError } from "../domain/errors";
import { validateEdgeTypes } from "../domain/graph";
import { sanitizeText } from "../domain/text";
import {
  CONFLUENCE_LINK_RULE,
  HIERARCHY_KINDS,
  HIERARCHY_RULES,
  confluencePageAri,
  jiraIssueAri,
  parseAri,
  suggestionKey,
  type Suggestion,
  type GoalExposure,
  type SuggestionRule,
  type AccountabilityChainResult,
  type AccountabilityChainGoal,
  type AccountabilityChainEntry,
  type TwgFocusAreaChildrenResult,
} from "../domain/twg";
import type { Investigation, Relationship, WorkItem } from "../domain/types";
import { listAll } from "../ports/repository";
import { assertOwned } from "./access";
import { z } from "zod";
import { authorize } from "./access";
import { audit } from "./audit";
import type { Ctx } from "./context";
import { K } from "./keys";
import { proposeRelationship } from "./graphService";
import { idString, parse } from "./validation";

const MAX_PROPOSALS_PER_CALL = 25;

const suggestSchema = z
  .object({
    workspaceId: idString,
    nodeType: z.enum(["jira_issue", "confluence_page"]),
    nodeId: idString,
  })
  .strict();
const proposeSchema = suggestSchema
  .extend({
    selections: z
      .array(z.string().min(3).max(300))
      .min(1)
      .max(MAX_PROPOSALS_PER_CALL),
  })
  .strict();

export interface Unmatched {
  ari: string;
  title: string;
  via: string;
  reason: "not_in_synced_sources" | "no_impact_type_for_this_link";
}

export interface SuggestionResult {
  available: true;
  origin: {
    nodeType: "jira_issue" | "confluence_page";
    nodeId: string;
    title: string;
  };
  suggestions: (Suggestion & { alreadyRecorded: boolean })[];
  unmatched: Unmatched[];
  truncated: boolean;
  notes: string[];
}

function requireEnabled(ctx: Ctx): void {
  if (!ctx.features.teamworkGraph) {
    throw new AppError(
      "APP_CONFIGURATION_REQUIRED",
      "Teamwork Graph suggestions are disabled for this installation. Set ASMPT0_FEATURE_TWG to true and redeploy.",
    );
  }
  if (!ctx.siteId)
    throw new AppError(
      "APP_CONFIGURATION_REQUIRED",
      "The Atlassian site ID is not available in this context.",
    );
}

/**
 * Derive relationship suggestions from Teamwork Graph for one synced Jira issue or Confluence page.
 * Read-only: nothing is stored. Related objects are matched to this workspace's synced work items by external ID;
 * anything else is reported as unmatched, never invented as a node.
 */
export async function suggest(
  ctx: Ctx,
  payload: unknown,
): Promise<SuggestionResult> {
  const input = parse(suggestSchema, payload);
  await authorize(ctx, input.workspaceId, "contribute");
  requireEnabled(ctx);
  return derive(ctx, input.workspaceId, input.nodeType, input.nodeId);
}

async function derive(
  ctx: Ctx,
  workspaceId: string,
  nodeType: "jira_issue" | "confluence_page",
  nodeId: string,
): Promise<SuggestionResult> {
  const provider = nodeType === "jira_issue" ? "jira" : "confluence";
  const origin = await ctx.repo.get<WorkItem>(
    K.workItem(workspaceId, provider, nodeId),
  );
  if (!origin || origin.workspaceId !== workspaceId)
    throw new AppError(
      "NOT_FOUND",
      "That item is not among this workspace's synced sources. Sync its source first.",
    );
  if (!origin.externalId)
    throw new AppError(
      "APP_CONFIGURATION_REQUIRED",
      "This item was synced before Teamwork Graph support. Sync its source again.",
    );
  const siteId = ctx.siteId as string;
  const ari =
    nodeType === "jira_issue"
      ? jiraIssueAri(siteId, origin.externalId)
      : confluencePageAri(siteId, origin.externalId);
  if (!ari)
    throw new AppError(
      "VALIDATION_ERROR",
      "Could not build a valid identifier for this item.",
    );

  const items = await listAll<WorkItem>(
    ctx.repo,
    K.workItemPrefix(workspaceId),
    2000,
  );
  const byExternalId = new Map<string, WorkItem>();
  for (const w of items)
    if (w.externalId) byExternalId.set(`${w.provider}:${w.externalId}`, w);

  const queries: {
    via: string;
    rule: SuggestionRule;
    run: () => ReturnType<typeof ctx.ports.teamworkGraph.jiraRelated>;
  }[] =
    nodeType === "jira_issue"
      ? HIERARCHY_KINDS.map((kind) => ({
          via: `jiraWorkItemHierarchy:${kind}`,
          rule: HIERARCHY_RULES[kind],
          run: () => ctx.ports.teamworkGraph.jiraRelated(ari, kind),
        }))
      : [
          {
            via: "confluencePageLinkedConfluencePages",
            rule: CONFLUENCE_LINK_RULE,
            run: () => ctx.ports.teamworkGraph.confluenceLinkedPages(ari),
          },
        ];

  const existing = await listAll<Relationship>(
    ctx.repo,
    K.relationshipPrefix(workspaceId),
    2000,
  );
  const recorded = new Set(
    existing
      .filter((r) => r.status === "active" && r.reviewState !== "rejected")
      .map((r) => suggestionKey(r.relationshipType, r.fromNodeId, r.toNodeId)),
  );

  const suggestions: SuggestionResult["suggestions"] = [];
  const unmatched: Unmatched[] = [];
  const seen = new Set<string>();
  let truncated = false;
  const notes: string[] = [];

  for (const q of queries) {
    const result = await q.run();
    if (result.hasMore) truncated = true;
    for (const related of result.items) {
      const parsed = parseAri(related.ari);
      const title = sanitizeText(related.title, 160);
      if (!parsed || parsed.siteId !== siteId) {
        // Objects from other sites or malformed identifiers are never turned into relationships.
        unmatched.push({
          ari: sanitizeText(related.ari, 200),
          title,
          via: q.via,
          reason: "not_in_synced_sources",
        });
        continue;
      }
      const relatedProvider =
        parsed.app === "jira"
          ? "jira"
          : parsed.app === "confluence"
            ? "confluence"
            : null;
      const other = relatedProvider
        ? byExternalId.get(`${relatedProvider}:${parsed.objectId}`)
        : undefined;
      if (!other) {
        unmatched.push({
          ari: sanitizeText(related.ari, 200),
          title,
          via: q.via,
          reason: "not_in_synced_sources",
        });
        continue;
      }
      const from = q.rule.selfIsSource
        ? { type: nodeType, id: nodeId }
        : { type: other.nodeType, id: other.providerObjectId };
      const to = q.rule.selfIsSource
        ? { type: other.nodeType, id: other.providerObjectId }
        : { type: nodeType, id: nodeId };
      const check = validateEdgeTypes(
        q.rule.relationshipType,
        from.type,
        to.type,
      );
      if (!check.ok || (from.id === to.id && from.type === to.type)) {
        unmatched.push({
          ari: sanitizeText(related.ari, 200),
          title,
          via: q.via,
          reason: "no_impact_type_for_this_link",
        });
        continue;
      }
      const key = suggestionKey(q.rule.relationshipType, from.id, to.id);
      if (seen.has(key)) continue;
      seen.add(key);
      suggestions.push({
        key,
        via: q.via,
        relationshipType: q.rule.relationshipType,
        fromNodeType: from.type,
        fromNodeId: from.id,
        toNodeType: to.type,
        toNodeId: to.id,
        relatedTitle: title,
        explanation: `Teamwork Graph: ${q.rule.label}.`,
        impactEligible: q.rule.relationshipType !== "references",
        alreadyRecorded: recorded.has(key),
      });
    }
  }
  if (truncated)
    notes.push(
      "Teamwork Graph reported more related objects than the 25 returned per query. Results are incomplete.",
    );
  if (suggestions.length === 0 && unmatched.length === 0)
    notes.push(
      "Teamwork Graph returned nothing for this item. That can also mean the Teamwork Graph scopes were not granted by a site admin.",
    );
  notes.push(
    "Only objects from sources already synced into this workspace can become relationships.",
  );
  return {
    available: true,
    origin: { nodeType, nodeId, title: sanitizeText(origin.title, 160) },
    suggestions,
    unmatched,
    truncated,
    notes,
  };
}

/**
 * Turn selected suggestions into PROPOSED relationships. The server re-derives suggestions itself (as the calling
 * user), so a forged selection that Teamwork Graph does not return is ignored. Proposals are never verified:
 * a reviewer must still review each one, and until then they do not take part in path calculations.
 */
export async function proposeFromSuggestions(
  ctx: Ctx,
  payload: unknown,
): Promise<{
  proposed: Relationship[];
  skipped: { key: string; reason: string }[];
}> {
  const input = parse(proposeSchema, payload);
  await authorize(ctx, input.workspaceId, "contribute");
  requireEnabled(ctx);
  const derived = await derive(
    ctx,
    input.workspaceId,
    input.nodeType,
    input.nodeId,
  );
  const byKey = new Map(derived.suggestions.map((s) => [s.key, s]));
  const proposed: Relationship[] = [];
  const skipped: { key: string; reason: string }[] = [];
  for (const key of new Set(input.selections)) {
    const s = byKey.get(key);
    if (!s) {
      skipped.push({ key, reason: "not_suggested_by_teamwork_graph" });
      continue;
    }
    if (s.alreadyRecorded) {
      skipped.push({ key, reason: "already_recorded" });
      continue;
    }
    try {
      proposed.push(
        await proposeRelationship(
          ctx,
          {
            workspaceId: input.workspaceId,
            fromNodeType: s.fromNodeType,
            fromNodeId: s.fromNodeId,
            toNodeType: s.toNodeType,
            toNodeId: s.toNodeId,
            relationshipType: s.relationshipType,
            rationale:
              `Suggested by Teamwork Graph (${s.via}): ${s.explanation} Related object: "${s.relatedTitle}". Unverified until a reviewer decides.`.slice(
                0,
                1000,
              ),
            provenanceEvidenceIds: [],
          },
          { suggestedVia: "teamwork_graph" },
        ),
      );
    } catch (error) {
      if (
        error instanceof AppError &&
        (error.code === "DUPLICATE_REQUEST" ||
          error.code === "VALIDATION_ERROR" ||
          error.code === "NOT_FOUND")
      )
        skipped.push({ key, reason: error.code.toLowerCase() });
      else throw error;
    }
  }
  await audit(ctx, {
    workspaceId: input.workspaceId,
    action: "teamwork_graph.proposed",
    entityType: input.nodeType,
    entityId: input.nodeId,
    safeMetadata: { proposed: proposed.length, skipped: skipped.length },
  });
  return { proposed, skipped };
}

const goalSchema = z
  .object({ workspaceId: idString, investigationId: idString })
  .strict();
const MAX_WORK_ITEMS_FOR_GOALS = 10;

export interface GoalExposureResult {
  investigationId: string;
  goals: GoalExposure[];
  workItemsChecked: number;
  workItemsWithoutGoals: number;
  workItemsSkipped: {
    nodeId: string;
    reason: "no_external_id" | "not_synced" | "query_failed";
  }[];
  /** More reachable Jira work items than the per-call cap, or Teamwork Graph reported more goals than it returned. */
  truncated: boolean;
  notes: string[];
}

/**
 * Which goals does this investigation's exposure reach? Takes the Jira work items that recorded dependency paths
 * reach, asks Teamwork Graph (as the signed-in user) which goals each is linked to, and groups by goal.
 * Read-only and computed on demand: nothing is stored and no relationship is created. The goal link is a Teamwork
 * Graph fact that nobody reviewed in ASMPT0; the path to the work item keeps its own confirmed/possible class.
 */
export async function goalExposure(
  ctx: Ctx,
  payload: unknown,
): Promise<GoalExposureResult> {
  const input = parse(goalSchema, payload);
  await authorize(ctx, input.workspaceId, "read");
  requireEnabled(ctx);
  const investigation = assertOwned(
    await ctx.repo.get<Investigation>(
      K.investigation(input.workspaceId, input.investigationId),
    ),
    input.workspaceId,
    "Investigation",
  );
  const siteId = ctx.siteId as string;

  // One row per reachable Jira issue: strongest class and shallowest depth across its paths. Deterministic order.
  const reach = new Map<
    string,
    { impactClass: GoalExposure["strongestClass"]; depth: number }
  >();
  for (const p of investigation.impactPaths) {
    if (
      p.targetNodeType !== "jira_issue" ||
      p.reviewerDecision?.decision === "dismissed"
    )
      continue;
    const prev = reach.get(p.targetNodeId);
    const cls =
      p.impactClass === "confirmed_dependency"
        ? "confirmed_dependency"
        : "possible_exposure";
    reach.set(p.targetNodeId, {
      impactClass:
        prev?.impactClass === "confirmed_dependency" ||
        cls === "confirmed_dependency"
          ? "confirmed_dependency"
          : "possible_exposure",
      depth: Math.min(prev?.depth ?? p.depth, p.depth),
    });
  }
  const ordered = [...reach.entries()].sort(
    (a, b) => a[1].depth - b[1].depth || (a[0] < b[0] ? -1 : 1),
  );
  const chosen = ordered.slice(0, MAX_WORK_ITEMS_FOR_GOALS);
  let truncated = ordered.length > chosen.length;

  const skipped: GoalExposureResult["workItemsSkipped"] = [];
  const byGoal = new Map<string, GoalExposure>();
  let checked = 0;
  let withoutGoals = 0;
  let failures = 0;
  let lastFailure: unknown = null;

  for (const [nodeId, info] of chosen) {
    const item =
      (await ctx.repo.get<WorkItem>(
        K.workItem(input.workspaceId, "jira", nodeId),
      )) ?? undefined;
    if (!item || item.workspaceId !== input.workspaceId) {
      skipped.push({ nodeId, reason: "not_synced" });
      continue;
    }
    const ari = item.externalId ? jiraIssueAri(siteId, item.externalId) : null;
    if (!ari) {
      skipped.push({ nodeId, reason: "no_external_id" });
      continue;
    }
    try {
      const result = await ctx.ports.teamworkGraph.jiraWorkItemGoals(ari);
      checked += 1;
      if (result.hasMore) truncated = true;
      if (result.goals.length === 0) withoutGoals += 1;
      for (const g of result.goals) {
        const goal = {
          ...g,
          name: sanitizeText(g.name, 160),
          key: g.key ? sanitizeText(g.key, 40) : null,
          typeName: g.typeName ? sanitizeText(g.typeName, 60) : null,
        };
        const entry = byGoal.get(g.ari) ?? {
          goal,
          exposedWork: [],
          strongestClass: "possible_exposure" as const,
        };
        entry.exposedWork.push({
          nodeId,
          title: sanitizeText(
            item.issueKey ? `${item.issueKey} ${item.title}` : item.title,
            200,
          ),
          impactClass: info.impactClass,
          depth: info.depth,
        });
        if (info.impactClass === "confirmed_dependency")
          entry.strongestClass = "confirmed_dependency";
        byGoal.set(g.ari, entry);
      }
    } catch (error) {
      failures += 1;
      lastFailure = error;
      skipped.push({ nodeId, reason: "query_failed" });
    }
  }
  // If every attempted query failed, say so instead of reporting "no goals".
  if (checked === 0 && failures > 0 && lastFailure instanceof AppError)
    throw lastFailure;

  const goals = [...byGoal.values()].sort(
    (a, b) =>
      Number(b.strongestClass === "confirmed_dependency") -
        Number(a.strongestClass === "confirmed_dependency") ||
      b.exposedWork.length - a.exposedWork.length ||
      (a.goal.name < b.goal.name ? -1 : 1),
  );
  const notes: string[] = [
    "Goal links come from Teamwork Graph and were not reviewed in ASMPT0. The class shown is that of the recorded dependency path to the linked work item.",
  ];
  if (truncated)
    notes.push(
      `Only the ${MAX_WORK_ITEMS_FOR_GOALS} nearest work items were checked, or Teamwork Graph reported more goals than it returned. Results are incomplete.`,
    );
  if (checked > 0 && goals.length === 0)
    notes.push(
      "No linked goals were returned. That can also mean the Teamwork Graph goal scope was not granted by a site admin; the app cannot tell the difference.",
    );
  if (ordered.length === 0)
    notes.push(
      "No Jira work items are reachable from this investigation, so there is nothing to look up. Add and review relationships to Jira issues first.",
    );
  if (failures > 0)
    notes.push(`${failures} lookup(s) failed and were skipped.`);
  await audit(ctx, {
    workspaceId: input.workspaceId,
    action: "teamwork_graph.goal_exposure_viewed",
    entityType: "investigation",
    entityId: investigation.id,
    safeMetadata: { workItemsChecked: checked, goals: goals.length, truncated },
  });
  return {
    investigationId: investigation.id,
    goals,
    workItemsChecked: checked,
    workItemsWithoutGoals: withoutGoals,
    workItemsSkipped: skipped,
    truncated,
    notes,
  };
}

const chainSchema = z
  .object({ workspaceId: idString, investigationId: idString })
  .strict();
const MAX_WORK_ITEMS_FOR_CHAIN = 10;

/**
 * Accountability chain: for each exposed Jira work item, fetch the assignee's teams (atlassianUserInTeams) and
 * the linked goals (atlassianGoalByAri). Groups by goal. Read-only, computed on demand.
 */
export async function accountabilityChain(
  ctx: Ctx,
  payload: unknown,
): Promise<AccountabilityChainResult> {
  const input = parse(chainSchema, payload);
  await authorize(ctx, input.workspaceId, "read");
  requireEnabled(ctx);
  const investigation = assertOwned(
    await ctx.repo.get<Investigation>(
      K.investigation(input.workspaceId, input.investigationId),
    ),
    input.workspaceId,
    "Investigation",
  );
  const siteId = ctx.siteId as string;

  const reach = new Map<
    string,
    { impactClass: "confirmed_dependency" | "possible_exposure"; depth: number }
  >();
  for (const p of investigation.impactPaths) {
    if (
      p.targetNodeType !== "jira_issue" ||
      p.reviewerDecision?.decision === "dismissed"
    )
      continue;
    const prev = reach.get(p.targetNodeId);
    const cls =
      p.impactClass === "confirmed_dependency"
        ? "confirmed_dependency"
        : "possible_exposure";
    reach.set(p.targetNodeId, {
      impactClass:
        prev?.impactClass === "confirmed_dependency" ||
        cls === "confirmed_dependency"
          ? "confirmed_dependency"
          : "possible_exposure",
      depth: Math.min(prev?.depth ?? p.depth, p.depth),
    });
  }
  const ordered = [...reach.entries()].sort(
    (a, b) => a[1].depth - b[1].depth || (a[0] < b[0] ? -1 : 1),
  );
  const chosen = ordered.slice(0, MAX_WORK_ITEMS_FOR_CHAIN);
  let truncated = ordered.length > chosen.length;

  const notes: string[] = [
    "Goal details come from Teamwork Graph (atlassianGoalByAri) and were not reviewed in ASMPT0.",
    "Team membership comes from Teamwork Graph (atlassianUserInTeams) and was not reviewed in ASMPT0.",
  ];

  const byGoal = new Map<string, AccountabilityChainGoal>();
  let checked = 0;
  let failures = 0;
  let lastFailure: unknown = null;

  for (const [nodeId, info] of chosen) {
    const item =
      (await ctx.repo.get<WorkItem>(
        K.workItem(input.workspaceId, "jira", nodeId),
      )) ?? undefined;
    if (!item || item.workspaceId !== input.workspaceId) continue;
    const ari = item.externalId ? jiraIssueAri(siteId, item.externalId) : null;
    if (!ari) continue;

    try {
      const goalResult = await ctx.ports.teamworkGraph.jiraWorkItemGoals(ari);
      checked += 1;
      if (goalResult.hasMore) truncated = true;

      // Fetch assignee teams if assignee available
      const assigneeId = item.assigneeId ?? null;
      let assigneeTeams: import("../domain/twg").TwgTeam[] = [];
      if (assigneeId) {
        try {
          const teamsResult =
            await ctx.ports.teamworkGraph.atlassianUserInTeams(assigneeId);
          assigneeTeams = teamsResult.teams.slice(0, 5);
        } catch {
          // non-fatal: missing teams means less enrichment, not a failure
        }
      }

      for (const g of goalResult.goals) {
        // Fetch goal detail if not yet cached
        if (!byGoal.has(g.ari)) {
          let goalDetail: import("../domain/twg").TwgGoalDetail | null = null;
          try {
            const detailResult =
              await ctx.ports.teamworkGraph.atlassianGoalByAri(g.ari);
            goalDetail = detailResult.goal;
          } catch {
            // fall back to basic goal info
          }
          if (!goalDetail) {
            // Construct a minimal TwgGoalDetail from TwgGoal
            goalDetail = {
              ...g,
              status: null,
              ownerId: null,
              description: null,
            };
          }
          byGoal.set(g.ari, {
            goal: { ...goalDetail, source: 'teamwork_graph' as const },
            exposedWork: [],
            strongestClass: "possible_exposure",
          });
        }
        const entry: AccountabilityChainEntry = {
          nodeId,
          title: sanitizeText(
            item.issueKey ? `${item.issueKey} ${item.title}` : item.title,
            200,
          ),
          impactClass: info.impactClass,
          depth: info.depth,
          assigneeId,
          assigneeTeams,
          goalAri: g.ari,
          source: 'teamwork_graph' as const,
        };
        const existing = byGoal.get(g.ari)!;
        existing.exposedWork.push(entry);
        if (info.impactClass === "confirmed_dependency")
          existing.strongestClass = "confirmed_dependency";
        byGoal.set(g.ari, existing);
      }
    } catch (error) {
      failures += 1;
      lastFailure = error;
    }
  }

  if (checked === 0 && failures > 0 && lastFailure instanceof AppError)
    throw lastFailure;

  const goals = [...byGoal.values()].sort(
    (a, b) =>
      Number(b.strongestClass === "confirmed_dependency") -
        Number(a.strongestClass === "confirmed_dependency") ||
      b.exposedWork.length - a.exposedWork.length ||
      (a.goal.name < b.goal.name ? -1 : 1),
  );

  if (truncated)
    notes.push(
      `Only the ${MAX_WORK_ITEMS_FOR_CHAIN} nearest work items were checked. Results are incomplete.`,
    );
  if (ordered.length === 0)
    notes.push(
      "No Jira work items are reachable from this investigation, so there is nothing to look up. Add and review relationships to Jira issues first.",
    );
  if (failures > 0)
    notes.push(`${failures} lookup(s) failed and were skipped.`);

  await audit(ctx, {
    workspaceId: input.workspaceId,
    action: "teamwork_graph.accountability_chain_viewed",
    entityType: "investigation",
    entityId: investigation.id,
    safeMetadata: { workItemsChecked: checked, goals: goals.length, truncated },
  });
  return {
    investigationId: investigation.id,
    entries: goals.flatMap((g) => g.exposedWork),
    goals,
    workItemsChecked: checked,
    truncated,
    notes,
  };
}

/**
 * Thin wrapper to fetch focus area children via Teamwork Graph. No investigation lookup; permission
 * is enforced by Teamwork Graph itself for the calling user.
 */
export async function focusAreaChildrenQuery(
  ctx: Ctx,
  focusAreaAri: string,
): Promise<TwgFocusAreaChildrenResult> {
  requireEnabled(ctx);
  return ctx.ports.teamworkGraph.focusAreaChildren(focusAreaAri);
}

