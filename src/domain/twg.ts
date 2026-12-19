import type { NodeType } from "./types";

/**
 * Teamwork Graph (Forge Preview) mapping. Pure code: builds ARIs and turns "related object" results into
 * relationship PROPOSALS. Nothing here verifies anything; reviewers still decide.
 * ARI shape: ari:cloud:{app}:{siteId}:{objectType}/{objectId} (https://developer.atlassian.com/platform/teamwork-graph/understanding-aris/).
 */

const SITE_ID = /^[0-9a-fA-F-]{8,64}$/;
const NUMERIC = /^\d{1,20}$/;

export const isSiteId = (value: string): boolean => SITE_ID.test(value);

export const jiraIssueAri = (siteId: string, issueId: string): string | null =>
  isSiteId(siteId) && NUMERIC.test(issueId)
    ? `ari:cloud:jira:${siteId}:issue/${issueId}`
    : null;

/** Confluence page ARI. The pattern follows the documented generic structure; confirm on a tenant. */
export const confluencePageAri = (
  siteId: string,
  pageId: string,
): string | null =>
  isSiteId(siteId) && NUMERIC.test(pageId)
    ? `ari:cloud:confluence:${siteId}:page/${pageId}`
    : null;

export interface ParsedAri {
  app: string;
  siteId: string;
  objectType: string;
  objectId: string;
}

export function parseAri(ari: string): ParsedAri | null {
  const match =
    /^ari:cloud:([a-z-]+):([0-9a-fA-F-]*):([a-z-]+)\/([A-Za-z0-9_.:-]{1,120})$/.exec(
      ari,
    );
  if (!match) return null;
  return {
    app: match[1] ?? "",
    siteId: match[2] ?? "",
    objectType: match[3] ?? "",
    objectId: match[4] ?? "",
  };
}

/** Kinds accepted by the curated query `jiraWorkItemHierarchy`. LINKED is omitted: it carries no impact semantics. */
export type HierarchyKind = "BLOCKS" | "BLOCKED_BY" | "CHILD" | "PARENT";
export const HIERARCHY_KINDS: readonly HierarchyKind[] = [
  "BLOCKS",
  "BLOCKED_BY",
  "CHILD",
  "PARENT",
];

export interface TwgRelatedItem {
  ari: string;
  title: string;
}

export interface SuggestionRule {
  relationshipType: string;
  /** true: this issue is the edge's source. false: the related object is the source. */
  selfIsSource: boolean;
  label: string;
}

/**
 * Direction is relative to the object passed to the query (curated query docs):
 * BLOCKED_BY returns work items that block it, CHILD returns its children, PARENT its parent.
 */
export const HIERARCHY_RULES: Readonly<Record<HierarchyKind, SuggestionRule>> =
  {
    BLOCKS: {
      relationshipType: "blocks",
      selfIsSource: true,
      label: "this issue blocks the related issue",
    },
    BLOCKED_BY: {
      relationshipType: "blocks",
      selfIsSource: false,
      label: "the related issue blocks this issue",
    },
    CHILD: {
      relationshipType: "contributes_to",
      selfIsSource: false,
      label: "the related child issue contributes to this issue",
    },
    PARENT: {
      relationshipType: "contributes_to",
      selfIsSource: true,
      label: "this issue contributes to its parent issue",
    },
  };

export const CONFLUENCE_LINK_RULE: SuggestionRule = {
  relationshipType: "references",
  selfIsSource: true,
  label: "this page links to the related page (context only)",
};

export interface Suggestion {
  /** Stable within a workspace: used to re-derive and match selections on the server. */
  key: string;
  via: string;
  relationshipType: string;
  fromNodeType: NodeType;
  fromNodeId: string;
  toNodeType: NodeType;
  toNodeId: string;
  relatedTitle: string;
  explanation: string;
  impactEligible: boolean;
}

export const suggestionKey = (
  relationshipType: string,
  fromId: string,
  toId: string,
): string => `${relationshipType}|${fromId}|${toId}`;

/** A goal linked to a Jira work item in Teamwork Graph (object type AtlassianGoal). Read-only; never stored. */
export interface TwgGoal {
  ari: string;
  name: string;
  key: string | null;
  url: string | null;
  typeName: string | null;
  archived: boolean;
  dueDate: string | null;
}

export interface GoalExposureItem {
  nodeId: string;
  title: string;
  impactClass: "confirmed_dependency" | "possible_exposure";
  depth: number;
}

export interface GoalExposure {
  goal: TwgGoal;
  /** Work reached by a recorded dependency path that Teamwork Graph links to this goal. */
  exposedWork: GoalExposureItem[];
  /** Confirmed only if at least one linked work item is reached by an all-verified path. The goal link itself is not reviewed in ASMPT0. */
  strongestClass: "confirmed_dependency" | "possible_exposure";
}

/** A team a user belongs to, returned by atlassianUserInTeams. */
export interface TwgTeam {
  id: string;
  displayName: string;
  teamType: string | null;
  smallAvatarImageUrl: string | null;
}

/** Result of atlassianUserInTeams. */
export interface TwgUserTeamsResult {
  teams: TwgTeam[];
  hasMore: boolean;
}

/** An enriched goal returned by atlassianGoalByAri (superset of TwgGoal). */
export interface TwgGoalDetail extends TwgGoal {
  status: string | null;
  ownerId: string | null;
  description: string | null;
}

/** Result of atlassianGoalByAri. */
export interface TwgGoalDetailResult {
  goal: TwgGoalDetail | null;
  hasMore: boolean;
}

/** A child node returned by focusAreaChildren (goal, focus area, or project). */
export interface TwgFocusAreaChild {
  ari: string;
  typeName: string; // 'AtlassianGoal' | 'FocusFocusArea' | 'AtlassianProject'
  name: string;
  url: string | null;
}

/** Result of focusAreaChildren. */
export interface TwgFocusAreaChildrenResult {
  children: TwgFocusAreaChild[];
  hasMore: boolean;
}

export interface AccountabilityChainEntry {
  nodeId: string;
  title: string;
  impactClass: "confirmed_dependency" | "possible_exposure";
  depth: number;
  assigneeId: string | null;
  assigneeTeams: TwgTeam[];
  goalAri: string | null;
  source: 'asmpt0' | 'teamwork_graph';
}

export interface AccountabilityChainGoal {
  goal: TwgGoalDetail & { source: 'teamwork_graph' };
  exposedWork: AccountabilityChainEntry[];
  strongestClass: "confirmed_dependency" | "possible_exposure";
}

export interface AccountabilityChainResult {
  investigationId: string;
  /** Flat list of all exposed work items across all goals, for consumers that do not need goal grouping. */
  entries: AccountabilityChainEntry[];
  goals: AccountabilityChainGoal[];
  workItemsChecked: number;
  truncated: boolean;
  notes: string[];
}

