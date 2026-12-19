import { AppError } from "../domain/errors";
import type {
  HierarchyKind,
  TwgGoal,
  TwgTeam,
  TwgGoalDetail,
  TwgFocusAreaChild,
} from "../domain/twg";
import type {
  TeamworkGraphPort,
  TwgGoalResult,
  TwgResult,
  TwgUserTeamsResult,
  TwgGoalDetailResult,
  TwgFocusAreaChildrenResult,
} from "../ports/teamworkGraph";
import { asArray, asBoolean, asRecord, asString } from "./http";

/**
 * Posts one GraphQL operation. Implemented with `asUser().requestTeamworkGraph(query, variables)` in Forge
 * and with a scripted fake in tests.
 */
export type GraphqlRequester = (
  query: string,
  variables: Record<string, unknown>,
) => Promise<{ status: number; json(): Promise<unknown> }>;

/** Curated query `jiraWorkItemHierarchy` (no registration step). Field names follow the curated-query catalog. */
export const JIRA_HIERARCHY_QUERY = `
query asmpt0_jiraHierarchy($id: ID!, $kinds: [JiraWorkItemHierarchyKind!]) {
  jiraWorkItemHierarchy(id: $id, kinds: $kinds, first: 25) {
    edges { node { __typename ... on JiraWorkItem { id title } } }
    pageInfo { hasNextPage }
  }
}`;

/** Curated query `confluencePageLinkedConfluencePages`. */
export const CONFLUENCE_LINKED_QUERY = `
query asmpt0_linkedPages($id: ID!) {
  confluencePageLinkedConfluencePages(id: $id, first: 25) {
    edges { node { __typename ... on ConfluencePage { id title } } }
    pageInfo { hasNextPage }
  }
}`;

/** Curated query `jiraWorkItemGoals`: goals linked to a work item. Needs read:graph:issue:jira and read:graph:goal:atlassian. */
export const JIRA_GOALS_QUERY = `
query asmpt0_workItemGoals($id: ID!) {
  jiraWorkItemGoals(id: $id, first: 25) {
    edges { node { __typename ... on AtlassianGoal { id name key url archived dueDateEndedAt goalType { name } } } }
    pageInfo { hasNextPage }
  }
}`;

/** Curated query `atlassianUserInTeams`: teams a user belongs to. Needs read:graph:user:atlassian and read:graph:team:atlassian. */
export const USER_TEAMS_QUERY = `
query asmpt0_userInTeams($id: ID!) {
  atlassianUserInTeams(id: $id, first: 25) {
    edges { node { __typename ... on AtlassianTeam { id displayName teamType smallAvatarImageUrl } } }
    pageInfo { hasNextPage }
  }
}`;

/** Curated query `atlassianGoalByAri`: full goal record. Needs read:graph:goal:atlassian. */
export const GOAL_BY_ARI_QUERY = `
query asmpt0_goalByAri($id: ID!) {
  atlassianGoalByAri(id: $id, first: 1) {
    edges { node { __typename ... on AtlassianGoal { id name key url archived dueDateEndedAt status ownerId description goalType { name } } } }
    pageInfo { hasNextPage }
  }
}`;

/** Curated query `focusAreaChildren`: children of a focus area. Needs read:graph:goal:atlassian. */
export const FOCUS_AREA_CHILDREN_QUERY = `
query asmpt0_focusAreaChildren($id: ID!) {
  focusAreaChildren(id: $id, first: 25) {
    edges { node { __typename ... on AtlassianGoal { id name url } ... on FocusFocusArea { id displayName url } ... on AtlassianProject { id name url } } }
    pageInfo { hasNextPage }
  }
}`;

const MAX_ITEMS = 25;

export function parseGoals(raw: unknown): TwgGoalResult {
  const body = asRecord(raw);
  const connection = asRecord(asRecord(body.data).jiraWorkItemGoals);
  if (asArray(body.errors).length > 0 && Object.keys(connection).length === 0) {
    throw new AppError(
      "SOURCE_UNAVAILABLE",
      "Teamwork Graph returned an error. It may not be enabled for this site, or its scopes were not granted.",
    );
  }
  const goals: TwgGoal[] = asArray(connection.edges)
    .map((edge) => asRecord(asRecord(edge).node))
    .filter((node) => asString(node.id).length > 0)
    .map((node) => ({
      ari: asString(node.id),
      name: asString(node.name),
      key: asString(node.key) || null,
      url: asString(node.url) || null,
      typeName: asString(asRecord(node.goalType).name) || null,
      archived: asBoolean(node.archived),
      dueDate: asString(node.dueDateEndedAt) || null,
    }))
    .slice(0, MAX_ITEMS);
  return {
    goals,
    hasMore: asBoolean(asRecord(connection.pageInfo).hasNextPage),
  };
}

export function parseConnection(raw: unknown, field: string): TwgResult {
  const body = asRecord(raw);
  const errors = asArray(body.errors);
  const data = asRecord(body.data);
  const connection = asRecord(data[field]);
  if (errors.length > 0 && Object.keys(connection).length === 0) {
    // Never echo provider error text: it can contain object details the user should not see in logs.
    throw new AppError(
      "SOURCE_UNAVAILABLE",
      "Teamwork Graph returned an error. It may not be enabled for this site, or its scopes were not granted.",
    );
  }
  const items = asArray(connection.edges)
    .map((edge) => asRecord(asRecord(edge).node))
    .map((node) => ({ ari: asString(node.id), title: asString(node.title) }))
    .filter((item) => item.ari.length > 0)
    .slice(0, MAX_ITEMS);
  return {
    items,
    hasMore: asBoolean(asRecord(connection.pageInfo).hasNextPage),
  };
}

export function parseUserTeams(raw: unknown): TwgUserTeamsResult {
  const body = asRecord(raw);
  const connection = asRecord(asRecord(body.data).atlassianUserInTeams);
  if (asArray(body.errors).length > 0 && Object.keys(connection).length === 0) {
    throw new AppError(
      "SOURCE_UNAVAILABLE",
      "Teamwork Graph returned an error. It may not be enabled for this site, or its scopes were not granted.",
    );
  }
  const teams: TwgTeam[] = asArray(connection.edges)
    .map((edge) => asRecord(asRecord(edge).node))
    .filter(
      (node) =>
        asString(node.__typename) === "AtlassianTeam" &&
        asString(node.id).length > 0,
    )
    .map((node) => ({
      id: asString(node.id),
      displayName: asString(node.displayName),
      teamType: asString(node.teamType) || null,
      smallAvatarImageUrl: asString(node.smallAvatarImageUrl) || null,
    }))
    .slice(0, MAX_ITEMS);
  return {
    teams,
    hasMore: asBoolean(asRecord(connection.pageInfo).hasNextPage),
  };
}

export function parseGoalDetail(raw: unknown): TwgGoalDetailResult {
  const body = asRecord(raw);
  const connection = asRecord(asRecord(body.data).atlassianGoalByAri);
  if (asArray(body.errors).length > 0 && Object.keys(connection).length === 0) {
    throw new AppError(
      "SOURCE_UNAVAILABLE",
      "Teamwork Graph returned an error. It may not be enabled for this site, or its scopes were not granted.",
    );
  }
  const edges = asArray(connection.edges);
  if (edges.length === 0) return { goal: null, hasMore: false };
  const node = asRecord(asRecord(edges[0]).node);
  if (asString(node.__typename) !== "AtlassianGoal" || !asString(node.id))
    return { goal: null, hasMore: false };
  const goal: TwgGoalDetail = {
    ari: asString(node.id),
    name: asString(node.name),
    key: asString(node.key) || null,
    url: asString(node.url) || null,
    typeName: asString(asRecord(node.goalType).name) || null,
    archived: asBoolean(node.archived),
    dueDate: asString(node.dueDateEndedAt) || null,
    status: asString(node.status) || null,
    ownerId:
      asString(node.ownerId) ||
      asString(asRecord(node.owner).accountId) ||
      null,
    description: asString(node.description) || null,
  };
  return {
    goal,
    hasMore: asBoolean(asRecord(connection.pageInfo).hasNextPage),
  };
}

export function parseFocusAreaChildren(
  raw: unknown,
): TwgFocusAreaChildrenResult {
  const body = asRecord(raw);
  const connection = asRecord(asRecord(body.data).focusAreaChildren);
  if (asArray(body.errors).length > 0 && Object.keys(connection).length === 0) {
    throw new AppError(
      "SOURCE_UNAVAILABLE",
      "Teamwork Graph returned an error. It may not be enabled for this site, or its scopes were not granted.",
    );
  }
  const children: TwgFocusAreaChild[] = asArray(connection.edges)
    .map((edge) => asRecord(asRecord(edge).node))
    .filter((node) => {
      const t = asString(node.__typename);
      return (
        (t === "AtlassianGoal" ||
          t === "FocusFocusArea" ||
          t === "AtlassianProject") &&
        asString(node.id).length > 0
      );
    })
    .map((node) => {
      const typeName = asString(node.__typename);
      const name =
        typeName === "FocusFocusArea"
          ? asString(node.displayName)
          : asString(node.name);
      return {
        ari: asString(node.id),
        typeName,
        name,
        url: asString(node.url) || null,
      };
    })
    .slice(0, MAX_ITEMS);
  return {
    children,
    hasMore: asBoolean(asRecord(connection.pageInfo).hasNextPage),
  };
}

export class TeamworkGraphAdapter implements TeamworkGraphPort {
  constructor(private readonly request: GraphqlRequester) {}

  async jiraRelated(issueAri: string, kind: HierarchyKind): Promise<TwgResult> {
    return this.run(
      JIRA_HIERARCHY_QUERY,
      { id: issueAri, kinds: [kind] },
      "jiraWorkItemHierarchy",
    );
  }

  async jiraWorkItemGoals(issueAri: string): Promise<TwgGoalResult> {
    return parseGoals(await this.send(JIRA_GOALS_QUERY, { id: issueAri }));
  }

  async confluenceLinkedPages(pageAri: string): Promise<TwgResult> {
    return this.run(
      CONFLUENCE_LINKED_QUERY,
      { id: pageAri },
      "confluencePageLinkedConfluencePages",
    );
  }

  async atlassianUserInTeams(userId: string): Promise<TwgUserTeamsResult> {
    return parseUserTeams(await this.send(USER_TEAMS_QUERY, { id: userId }));
  }

  async atlassianGoalByAri(goalAri: string): Promise<TwgGoalDetailResult> {
    return parseGoalDetail(await this.send(GOAL_BY_ARI_QUERY, { id: goalAri }));
  }

  async focusAreaChildren(
    focusAreaAri: string,
  ): Promise<TwgFocusAreaChildrenResult> {
    return parseFocusAreaChildren(
      await this.send(FOCUS_AREA_CHILDREN_QUERY, { id: focusAreaAri }),
    );
  }

  private async run(
    query: string,
    variables: Record<string, unknown>,
    field: string,
  ): Promise<TwgResult> {
    return parseConnection(await this.send(query, variables), field);
  }

  private async send(
    query: string,
    variables: Record<string, unknown>,
  ): Promise<unknown> {
    let response: { status: number; json(): Promise<unknown> };
    try {
      response = await this.request(query, variables);
    } catch {
      throw new AppError(
        "SOURCE_UNAVAILABLE",
        "Teamwork Graph could not be reached.",
        true,
      );
    }
    if (response.status === 401 || response.status === 403)
      throw new AppError("SOURCE_ACCESS_LOST", "Teamwork Graph denied access.");
    if (response.status === 429)
      throw new AppError(
        "RATE_LIMITED",
        "Teamwork Graph is rate limiting requests.",
        true,
      );
    if (response.status < 200 || response.status >= 300)
      throw new AppError(
        "SOURCE_UNAVAILABLE",
        "Teamwork Graph is unavailable.",
        response.status >= 500,
      );
    return response.json();
  }
}
