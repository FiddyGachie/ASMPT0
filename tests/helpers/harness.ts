import { AppError } from "../../src/domain/errors.js";
import type {
  AtlassianPorts,
  ConfluencePageRecord,
  ConfluencePort,
  ConfluenceSpace,
  JiraIssueRecord,
  JiraPort,
  JiraProject,
  PageResult,
  Visibility,
} from "../../src/ports/atlassian.js";
import { MemoryRepository } from "../../src/infra/memoryRepository.js";
import type {
  HierarchyKind,
  TwgGoal,
  TwgTeam,
  TwgGoalDetail,
  TwgFocusAreaChild,
} from "../../src/domain/twg";
import type {
  TeamworkGraphPort,
  TwgGoalResult,
  TwgResult,
  TwgUserTeamsResult,
  TwgGoalDetailResult,
  TwgFocusAreaChildrenResult,
} from "../../src/ports/teamworkGraph";
import {
  FEATURES_OFF,
  silentLogger,
  type Features,
  type Ctx,
} from "../../src/services/context.js";

/** Controllable fake Jira. Each test decides who can see what. */
export class FakeJira implements JiraPort {
  projects: JiraProject[] = [
    { id: "10000", key: "PMO", name: "PMO Programme" },
  ];
  issues = new Map<string, JiraIssueRecord>();
  /** Account IDs that may read. Undefined = everyone. */
  readers: Set<string> | undefined;
  createAllowed = true;
  failCreate: AppError | null = null;
  created: { key: string; payload: unknown }[] = [];
  appVisibility: Visibility = "visible";
  searchCalls: { jql: string; cursor: string | null }[] = [];
  pageSize = 2;
  currentAccount = "user-admin";
  rateLimitOnce = false;

  setActor(accountId: string): this {
    this.currentAccount = accountId;
    return this;
  }
  private canRead(): boolean {
    return !this.readers || this.readers.has(this.currentAccount);
  }
  addIssue(
    key: string,
    summary: string,
    body = "",
    updated = "2026-01-10T10:00:00.000+0000",
    status = "To Do",
  ): JiraIssueRecord {
    const issue: JiraIssueRecord = {
      id: String(this.issues.size + 1),
      key,
      summary,
      status,
      issueType: "Task",
      projectKey: key.split("-")[0] ?? "PMO",
      dueDate: null,
      updated,
      bodyText: body,
      canonicalUrl: `https://example.atlassian.net/browse/${key}`,
    };
    this.issues.set(key, issue);
    return issue;
  }
  async listProjects(
    query: string,
    startAt: number,
  ): Promise<PageResult<JiraProject> & { nextStartAt: number | null }> {
    if (!this.canRead()) throw new AppError("SOURCE_ACCESS_LOST", "denied");
    return {
      items: this.projects.filter((p) =>
        p.name.toLowerCase().includes(query.toLowerCase()),
      ),
      nextCursor: null,
      nextStartAt: startAt > 100 ? null : null,
    };
  }
  async getProject(key: string): Promise<JiraProject | null> {
    if (!this.canRead()) return null;
    return this.projects.find((p) => p.key === key) ?? null;
  }
  async searchIssues(
    jql: string,
    cursor: string | null,
  ): Promise<PageResult<JiraIssueRecord>> {
    this.searchCalls.push({ jql, cursor });
    if (this.rateLimitOnce) {
      this.rateLimitOnce = false;
      throw new AppError("RATE_LIMITED", "limited", true);
    }
    if (!this.canRead()) throw new AppError("SOURCE_ACCESS_LOST", "denied");
    const all = [...this.issues.values()].sort((a, b) =>
      a.updated.localeCompare(b.updated),
    );
    const start = cursor ? Number(cursor) : 0;
    const slice = all.slice(start, start + this.pageSize);
    return {
      items: slice,
      nextCursor:
        start + this.pageSize < all.length
          ? String(start + this.pageSize)
          : null,
    };
  }
  async getIssue(key: string): Promise<JiraIssueRecord | null> {
    if (!this.canRead()) return null;
    return this.issues.get(key) ?? null;
  }
  async hasProjectPermission(): Promise<boolean> {
    return this.createAllowed;
  }
  async createIssue(input: {
    projectKey: string;
    issueType: string;
    summary: string;
    description: string;
  }): Promise<{ key: string; id: string; url: string }> {
    if (this.failCreate) throw this.failCreate;
    const key = `${input.projectKey}-${100 + this.created.length}`;
    this.created.push({ key, payload: input });
    return {
      key,
      id: String(1000 + this.created.length),
      url: `https://example.atlassian.net/browse/${key}`,
    };
  }
  async probeIssueAsApp(
    key: string,
  ): Promise<{ visibility: Visibility; updated: string | null }> {
    const issue = this.issues.get(key);
    if (this.appVisibility !== "visible")
      return { visibility: this.appVisibility, updated: null };
    return {
      visibility: issue ? "visible" : "forbidden_or_missing",
      updated: issue?.updated ?? null,
    };
  }
}

export class FakeConfluence implements ConfluencePort {
  spaces: ConfluenceSpace[] = [
    { id: "501", key: "ERP", name: "ERP Programme" },
  ];
  pages = new Map<string, ConfluencePageRecord>();
  readers: Set<string> | undefined;
  currentAccount = "user-admin";
  appProbe: { visibility: Visibility; versionNumber: number | null } | null =
    null;
  setActor(accountId: string): this {
    this.currentAccount = accountId;
    return this;
  }
  private canRead(): boolean {
    return !this.readers || this.readers.has(this.currentAccount);
  }
  addPage(
    id: string,
    title: string,
    body: string,
    version = 1,
    updated = "2026-01-10T10:00:00.000Z",
    status = "current",
  ): ConfluencePageRecord {
    const page: ConfluencePageRecord = {
      id,
      title,
      spaceId: "501",
      status,
      versionNumber: version,
      updated,
      bodyText: body,
      canonicalUrl: `https://example.atlassian.net/wiki/pages/${id}`,
    };
    this.pages.set(id, page);
    return page;
  }
  async listSpaces(): Promise<PageResult<ConfluenceSpace>> {
    if (!this.canRead()) throw new AppError("SOURCE_ACCESS_LOST", "denied");
    return { items: this.spaces, nextCursor: null };
  }
  async getSpaceByKey(key: string): Promise<ConfluenceSpace | null> {
    return this.canRead()
      ? (this.spaces.find((s) => s.key === key) ?? null)
      : null;
  }
  async listPages(
    _spaceId: string,
    cursor: string | null,
  ): Promise<PageResult<ConfluencePageRecord>> {
    if (!this.canRead()) throw new AppError("SOURCE_ACCESS_LOST", "denied");
    const all = [...this.pages.values()].sort((a, b) =>
      b.updated.localeCompare(a.updated),
    );
    const start = cursor ? Number(cursor) : 0;
    return {
      items: all.slice(start, start + 2),
      nextCursor: start + 2 < all.length ? String(start + 2) : null,
    };
  }
  async getPage(id: string): Promise<ConfluencePageRecord | null> {
    return this.canRead() ? (this.pages.get(id) ?? null) : null;
  }
  async probePageAsApp(
    id: string,
  ): Promise<{ visibility: Visibility; versionNumber: number | null }> {
    if (this.appProbe) return this.appProbe;
    const page = this.pages.get(id);
    if (!page)
      return { visibility: "forbidden_or_missing", versionNumber: null };
    if (page.status === "trashed")
      return { visibility: "deleted", versionNumber: null };
    return { visibility: "visible", versionNumber: page.versionNumber };
  }
}

export const SITE_ID = "0a1b2c3d-1111-2222-3333-444455556666";

/** Scripted Teamwork Graph. Results are whatever the "current user" would see; tests set them per query. */
export class FakeTwg implements TeamworkGraphPort {
  hierarchy: Partial<Record<HierarchyKind, TwgResult>> = {};
  linkedPages: TwgResult = { items: [], hasMore: false };
  /** Goals per issue ARI. Anything not listed has no linked goals. */
  goals: Record<string, TwgGoal[]> = {};
  goalsHasMore = false;
  /** Issue ARIs for which the goal query fails. */
  goalErrors: Record<string, AppError> = {};
  /** Teams per user ID. Anything not listed has no teams. */
  userTeams: Record<string, TwgTeam[]> = {};
  userTeamsHasMore = false;
  /** User IDs for which the userTeams query fails. */
  userTeamErrors: Record<string, AppError> = {};
  /** Goal details per goal ARI. */
  goalDetails: Record<string, TwgGoalDetail> = {};
  /** Focus area children per focus area ARI. */
  focusAreaChildResults: Record<string, TwgFocusAreaChild[]> = {};
  focusAreaHasMore = false;
  error: AppError | null = null;
  calls: { kind: string; ari: string }[] = [];
  async jiraRelated(issueAri: string, kind: HierarchyKind): Promise<TwgResult> {
    this.calls.push({ kind, ari: issueAri });
    if (this.error) throw this.error;
    return this.hierarchy[kind] ?? { items: [], hasMore: false };
  }
  async jiraWorkItemGoals(issueAri: string): Promise<TwgGoalResult> {
    this.calls.push({ kind: "goals", ari: issueAri });
    if (this.error) throw this.error;
    const failure = this.goalErrors[issueAri];
    if (failure) throw failure;
    return { goals: this.goals[issueAri] ?? [], hasMore: this.goalsHasMore };
  }
  async confluenceLinkedPages(pageAri: string): Promise<TwgResult> {
    this.calls.push({ kind: "linkedPages", ari: pageAri });
    if (this.error) throw this.error;
    return this.linkedPages;
  }
  async atlassianUserInTeams(userId: string): Promise<TwgUserTeamsResult> {
    this.calls.push({ kind: "atlassianUserInTeams", ari: userId });
    if (this.error) throw this.error;
    const failure = this.userTeamErrors[userId];
    if (failure) throw failure;
    return {
      teams: this.userTeams[userId] ?? [],
      hasMore: this.userTeamsHasMore,
    };
  }
  async atlassianGoalByAri(goalAri: string): Promise<TwgGoalDetailResult> {
    this.calls.push({ kind: "atlassianGoalByAri", ari: goalAri });
    if (this.error) throw this.error;
    const detail = this.goalDetails[goalAri];
    return { goal: detail ?? null, hasMore: false };
  }
  async focusAreaChildren(
    focusAreaAri: string,
  ): Promise<TwgFocusAreaChildrenResult> {
    this.calls.push({ kind: "focusAreaChildren", ari: focusAreaAri });
    if (this.error) throw this.error;
    return {
      children: this.focusAreaChildResults[focusAreaAri] ?? [],
      hasMore: this.focusAreaHasMore,
    };
  }
}
export interface World {
  repo: MemoryRepository;
  jira: FakeJira;
  confluence: FakeConfluence;
  twg: FakeTwg;
  features: Features;
  clock: { time: number };
  /** Context for a given account. Switches the fakes' acting user to match, like Forge asUser would. */
  as(accountId: string): Ctx;
  logs: { level: string; message: string; fields?: Record<string, unknown> }[];
}

export function makeWorld(): World {
  const repo = new MemoryRepository();
  const jira = new FakeJira();
  const confluence = new FakeConfluence();
  const twg = new FakeTwg();
  const features: Features = { ...FEATURES_OFF };
  const clock = { time: Date.parse("2026-02-01T09:00:00.000Z") };
  repo.now = () => clock.time;
  let counter = 0;
  const logs: World["logs"] = [];
  const ports: AtlassianPorts = { jira, confluence, teamworkGraph: twg };
  return {
    repo,
    jira,
    confluence,
    twg,
    features,
    clock,
    logs,
    as(accountId: string): Ctx {
      jira.setActor(accountId);
      confluence.setActor(accountId);
      return {
        repo,
        ports,
        accountId,
        installationId: "install-1",
        siteId: SITE_ID,
        correlationId: `corr-${accountId}`,
        now: () => new Date((clock.time += 1000)),
        newId: (prefix) =>
          `${prefix}_${String((counter += 1)).padStart(5, "0")}`,
        log: {
          info: (message, fields) =>
            logs.push({ level: "info", message, fields }),
          warn: (message, fields) =>
            logs.push({ level: "warn", message, fields }),
          error: (message, fields) =>
            logs.push({ level: "error", message, fields }),
        },
        features,
      };
    },
  };
}

export { silentLogger };
