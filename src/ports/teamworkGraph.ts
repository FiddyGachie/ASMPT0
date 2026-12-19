import type {
  HierarchyKind,
  TwgGoal,
  TwgRelatedItem,
  TwgUserTeamsResult,
  TwgGoalDetailResult,
  TwgFocusAreaChildrenResult,
} from "../domain/twg";

export type {
  TwgUserTeamsResult,
  TwgGoalDetailResult,
  TwgFocusAreaChildrenResult,
};

export interface TwgResult {
  items: TwgRelatedItem[];
  /** True when the API reported more results than the 25 returned. */
  hasMore: boolean;
}

/**
 * Teamwork Graph (Forge Preview). Calls always run as the signed-in user, so results are permission-filtered by
 * Atlassian. Missing scopes or a disabled admin grant produce empty results, not errors.
 */
export interface TwgGoalResult {
  goals: TwgGoal[];
  hasMore: boolean;
}

export interface TeamworkGraphPort {
  /** Goals linked to a Jira work item (curated query jiraWorkItemGoals). */
  jiraWorkItemGoals(issueAri: string): Promise<TwgGoalResult>;
  jiraRelated(issueAri: string, kind: HierarchyKind): Promise<TwgResult>;
  confluenceLinkedPages(pageAri: string): Promise<TwgResult>;
  /** Teams a user belongs to (atlassianUserInTeams). Needs read:graph:user:atlassian + read:graph:team:atlassian. */
  atlassianUserInTeams(userId: string): Promise<TwgUserTeamsResult>;
  /** Full goal record by ARI (atlassianGoalByAri). Needs read:graph:goal:atlassian. */
  atlassianGoalByAri(goalAri: string): Promise<TwgGoalDetailResult>;
  /** Immediate children of a focus area (focusAreaChildren). Needs read:graph:goal:atlassian. */
  focusAreaChildren(focusAreaAri: string): Promise<TwgFocusAreaChildrenResult>;
}
