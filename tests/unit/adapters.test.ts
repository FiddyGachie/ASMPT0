import { describe, expect, it } from "vitest";
import { ConfluenceAdapter } from "../../src/infra/confluenceAdapter.js";
import type { HttpResponse, Requester } from "../../src/infra/http.js";
import {
  plainTextFromAdf,
  plainTextFromStorage,
} from "../../src/infra/http.js";
import {
  JiraAdapter,
  jqlString,
  normalizeIssue,
} from "../../src/infra/jiraAdapter.js";
import { parseSourceEvent } from "../../src/services/eventService.js";

const res = (
  status: number,
  body: unknown = {},
  retryAfterSeconds: number | null = null,
): HttpResponse => ({ status, retryAfterSeconds, json: async () => body });
const retry = {
  maxAttempts: 3,
  baseDelayMs: 10,
  maxDelayMs: 100,
  random: () => 0.5,
  sleep: async () => undefined,
};

function scripted(responses: HttpResponse[]): {
  request: Requester;
  calls: { method: string; path: string; body?: unknown }[];
} {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  let i = 0;
  return {
    calls,
    request: async (method, path, body) => {
      calls.push({ method, path, body });
      const next = responses[Math.min(i, responses.length - 1)];
      i += 1;
      if (!next) throw new Error("no response scripted");
      return next;
    },
  };
}

const issue = (key: string, updated = "2026-01-01T00:00:00.000+0000") => ({
  id: "1",
  key,
  self: "https://acme.atlassian.net/rest/api/3/issue/1",
  fields: {
    summary: "Supplier API",
    status: { name: "In Progress" },
    issuetype: { name: "Task" },
    project: { key: "PMO" },
    duedate: "2026-12-10",
    updated,
    description: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "Delivery slips to January." }],
        },
      ],
    },
  },
});

describe("Jira adapter", () => {
  it("normalizes an issue, extracts ADF text and builds a canonical URL from the site origin", () => {
    const n = normalizeIssue(issue("PMO-1"));
    expect(n).toMatchObject({
      key: "PMO-1",
      summary: "Supplier API",
      status: "In Progress",
      projectKey: "PMO",
      dueDate: "2026-12-10",
      canonicalUrl: "https://acme.atlassian.net/browse/PMO-1",
    });
    expect(n.bodyText).toContain("Delivery slips to January.");
  });

  it("tolerates malformed provider records", () => {
    expect(normalizeIssue(null)).toMatchObject({
      key: "",
      summary: "",
      status: "Unknown",
    });
    expect(normalizeIssue({ key: 5, fields: "x" }).key).toBe("");
  });

  it("paginates searches with a token and bounds page size", async () => {
    const { request, calls } = scripted([
      res(200, { issues: [issue("PMO-1")], nextPageToken: "tok2" }),
      res(200, { issues: [issue("PMO-2")] }),
    ]);
    const jira = new JiraAdapter(request, request, retry);
    const first = await jira.searchIssues('project = "PMO"', null, 500);
    expect(first.nextCursor).toBe("tok2");
    const second = await jira.searchIssues('project = "PMO"', "tok2", 50);
    expect(second.nextCursor).toBeNull();
    expect(calls[0]?.path).toBe("/rest/api/3/search/jql");
    expect((calls[0]?.body as { maxResults: number }).maxResults).toBe(50);
    expect((calls[1]?.body as { nextPageToken: string }).nextPageToken).toBe(
      "tok2",
    );
  });

  it("retries 429 with backoff then succeeds", async () => {
    const { request, calls } = scripted([
      res(429, {}, 1),
      res(503),
      res(200, { issues: [] }),
    ]);
    const jira = new JiraAdapter(request, request, retry);
    await expect(jira.searchIssues("x", null, 10)).resolves.toMatchObject({
      items: [],
    });
    expect(calls).toHaveLength(3);
  });

  it("surfaces exhausted rate limits as a transient typed error without leaking bodies", async () => {
    const { request } = scripted([res(429, { secret: "body" })]);
    const jira = new JiraAdapter(request, request, retry);
    await expect(jira.searchIssues("x", null, 10)).rejects.toMatchObject({
      code: "RATE_LIMITED",
      transient: true,
    });
  });

  it("treats 403 as access lost (permanent, not retried) and 404 as null", async () => {
    const denied = scripted([res(403)]);
    await expect(
      new JiraAdapter(denied.request, denied.request, retry).getIssue("PMO-1"),
    ).rejects.toMatchObject({ code: "SOURCE_ACCESS_LOST" });
    expect(denied.calls).toHaveLength(1);
    const missing = scripted([res(404)]);
    await expect(
      new JiraAdapter(missing.request, missing.request, retry).getIssue(
        "PMO-1",
      ),
    ).resolves.toBeNull();
  });

  it("rejects malformed keys before making a request", async () => {
    const { request, calls } = scripted([res(200)]);
    const jira = new JiraAdapter(request, request, retry);
    await expect(jira.getIssue("../../etc/passwd")).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
    });
    await expect(jira.getProject("pmo; DROP")).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
    });
    expect(calls).toHaveLength(0);
  });

  it("escapes JQL strings", () => {
    expect(jqlString('a"b\\c')).toBe('"a\\"b\\\\c"');
  });

  it("reads project permission from mypermissions", async () => {
    const yes = scripted([
      res(200, { permissions: { CREATE_ISSUES: { havePermission: true } } }),
    ]);
    expect(
      await new JiraAdapter(
        yes.request,
        yes.request,
        retry,
      ).hasProjectPermission("PMO", "CREATE_ISSUES"),
    ).toBe(true);
    expect(yes.calls[0]?.path).toContain("projectKey=PMO");
    const no = scripted([
      res(200, { permissions: { CREATE_ISSUES: { havePermission: false } } }),
    ]);
    expect(
      await new JiraAdapter(no.request, no.request, retry).hasProjectPermission(
        "PMO",
        "CREATE_ISSUES",
      ),
    ).toBe(false);
  });

  it("creates an issue exactly once without automatic retry, even on 5xx", async () => {
    const ok = scripted([
      res(201, {
        id: "10",
        key: "PMO-9",
        self: "https://acme.atlassian.net/rest/api/3/issue/10",
      }),
    ]);
    const created = await new JiraAdapter(
      ok.request,
      ok.request,
      retry,
    ).createIssue({
      projectKey: "PMO",
      issueType: "Task",
      summary: "s",
      description: "d",
    });
    expect(created).toEqual({
      key: "PMO-9",
      id: "10",
      url: "https://acme.atlassian.net/browse/PMO-9",
    });
    const down = scripted([res(503), res(201, { key: "PMO-10" })]);
    await expect(
      new JiraAdapter(down.request, down.request, retry).createIssue({
        projectKey: "PMO",
        issueType: "Task",
        summary: "s",
        description: "d",
      }),
    ).rejects.toMatchObject({ code: "SOURCE_UNAVAILABLE" });
    expect(down.calls).toHaveLength(1);
  });

  it("probes issues as the app and never returns content", async () => {
    const asApp = scripted([
      res(200, { fields: { updated: "2026-02-02T00:00:00.000+0000" } }),
    ]);
    const user = scripted([res(500)]);
    const probe = await new JiraAdapter(
      user.request,
      asApp.request,
      retry,
    ).probeIssueAsApp("PMO-1");
    expect(probe).toEqual({
      visibility: "visible",
      updated: "2026-02-02T00:00:00.000+0000",
    });
    expect(user.calls).toHaveLength(0);
    const hidden = scripted([res(404)]);
    expect(
      (
        await new JiraAdapter(
          user.request,
          hidden.request,
          retry,
        ).probeIssueAsApp("PMO-1")
      ).visibility,
    ).toBe("forbidden_or_missing");
  });
});

describe("Confluence adapter", () => {
  const page = (id: string, updated: string, status = "current") => ({
    id,
    title: `Page ${id}`,
    spaceId: "501",
    status,
    version: { number: 3, createdAt: updated },
    body: { storage: { value: "<p>Supplier <b>delayed</b> &amp; late</p>" } },
    _links: { webui: `/spaces/ERP/pages/${id}` },
  });

  it("lists pages with cursor pagination, normalizing storage HTML and canonical URLs", async () => {
    const { request, calls } = scripted([
      res(200, {
        results: [page("1", "2026-01-02T00:00:00Z")],
        _links: {
          base: "https://acme.atlassian.net/wiki",
          next: "/wiki/api/v2/spaces/501/pages?cursor=abc123&limit=25",
        },
      }),
    ]);
    const result = await new ConfluenceAdapter(
      request,
      request,
      retry,
    ).listPages("501", null, 100);
    expect(result.nextCursor).toBe("abc123");
    expect(result.items[0]).toMatchObject({
      id: "1",
      versionNumber: 3,
      canonicalUrl: "https://acme.atlassian.net/wiki/spaces/ERP/pages/1",
    });
    expect(result.items[0]?.bodyText).toBe("Supplier delayed & late");
    expect(calls[0]?.path).toContain("limit=25");
  });

  it("returns null for missing pages and surfaces 403 as access lost", async () => {
    const missing = scripted([res(404)]);
    expect(
      await new ConfluenceAdapter(
        missing.request,
        missing.request,
        retry,
      ).getPage("42"),
    ).toBeNull();
    const denied = scripted([res(403)]);
    await expect(
      new ConfluenceAdapter(denied.request, denied.request, retry).getPage(
        "42",
      ),
    ).rejects.toMatchObject({ code: "SOURCE_ACCESS_LOST" });
  });

  it("rejects non-numeric IDs before calling", async () => {
    const { request, calls } = scripted([res(200)]);
    await expect(
      new ConfluenceAdapter(request, request, retry).getPage("1/../2"),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(calls).toHaveLength(0);
  });

  it("detects trashed pages via the app probe", async () => {
    const probe = scripted([
      res(200, page("1", "2026-01-01T00:00:00Z", "trashed")),
    ]);
    expect(
      await new ConfluenceAdapter(
        probe.request,
        probe.request,
        retry,
      ).probePageAsApp("1"),
    ).toEqual({ visibility: "deleted", versionNumber: null });
  });
});

describe("text extraction", () => {
  it("bounds ADF and storage extraction", () => {
    const long = {
      type: "doc",
      content: Array.from({ length: 200 }, () => ({
        type: "paragraph",
        content: [{ type: "text", text: "word ".repeat(20) }],
      })),
    };
    expect(plainTextFromAdf(long).length).toBeLessThanOrEqual(4100);
    expect(plainTextFromStorage("<script>alert(1)</script><p>hi</p>")).toBe(
      "hi",
    );
  });
});

describe("event parsing", () => {
  it("parses Jira and Confluence events and rejects malformed ones", () => {
    expect(
      parseSourceEvent({
        eventType: "avi:jira:updated:issue",
        issue: { key: "PMO-12", fields: { updated: "x" } },
      }),
    ).toMatchObject({
      provider: "jira",
      objectId: "PMO-12",
      containerKey: "PMO",
      kind: "updated",
    });
    expect(
      parseSourceEvent({
        eventType: "avi:jira:deleted:issue",
        issue: { key: "PMO-12" },
      })?.kind,
    ).toBe("deleted");
    expect(
      parseSourceEvent({
        eventType: "avi:confluence:updated:page",
        content: { id: "99", space: { key: "ERP" } },
      }),
    ).toMatchObject({
      provider: "confluence",
      objectId: "99",
      containerKey: "ERP",
    });
    for (const bad of [
      null,
      {},
      { eventType: "avi:jira:updated:issue", issue: { key: "not a key" } },
      {
        eventType: "avi:confluence:updated:page",
        content: { id: "x", space: { key: "ERP" } },
      },
      { eventType: "avi:other:thing" },
    ])
      expect(parseSourceEvent(bad)).toBeNull();
  });
});

describe("new TWG adapter methods", () => {
  it("atlassianUserInTeams: sends the correct query and parses AtlassianTeam nodes", async () => {
    const seen: { query: string; variables: Record<string, unknown> }[] = [];
    const { TeamworkGraphAdapter, USER_TEAMS_QUERY, parseUserTeams } =
      await import("../../src/infra/teamworkGraphAdapter.js");
    const adapter = new TeamworkGraphAdapter(async (query, variables) => {
      seen.push({ query, variables });
      return {
        status: 200,
        json: async () => ({
          data: {
            atlassianUserInTeams: {
              edges: [
                {
                  node: {
                    __typename: "AtlassianTeam",
                    id: "team-1",
                    displayName: "ERP Core",
                    teamType: "MEMBER",
                    smallAvatarImageUrl: "https://x/avatar.png",
                  },
                },
                { node: { __typename: "Other" } },
              ],
              pageInfo: { hasNextPage: false },
            },
          },
        }),
      };
    });
    const out = await adapter.atlassianUserInTeams("user-abc");
    expect(out).toEqual({
      teams: [
        {
          id: "team-1",
          displayName: "ERP Core",
          teamType: "MEMBER",
          smallAvatarImageUrl: "https://x/avatar.png",
        },
      ],
      hasMore: false,
    });
    expect(seen[0]?.variables).toEqual({ id: "user-abc" });
    expect(USER_TEAMS_QUERY).toContain("atlassianUserInTeams");
    expect(() => parseUserTeams({ errors: [{ message: "err" }] })).toThrowError(
      /scopes were not granted/,
    );
  });

  it("atlassianGoalByAri: sends the correct query and parses enriched AtlassianGoal", async () => {
    const seen: { query: string; variables: Record<string, unknown> }[] = [];
    const { TeamworkGraphAdapter, GOAL_BY_ARI_QUERY, parseGoalDetail } =
      await import("../../src/infra/teamworkGraphAdapter.js");
    const adapter = new TeamworkGraphAdapter(async (query, variables) => {
      seen.push({ query, variables });
      return {
        status: 200,
        json: async () => ({
          data: {
            atlassianGoalByAri: {
              edges: [
                {
                  node: {
                    __typename: "AtlassianGoal",
                    id: "ari:g1",
                    name: "Launch ERP",
                    key: "G-1",
                    url: "https://x/g1",
                    archived: false,
                    dueDateEndedAt: "2026-12-31",
                    status: "on-track",
                    ownerId: "user-owner",
                    description: "Big goal",
                    goalType: { name: "Objective" },
                  },
                },
              ],
              pageInfo: { hasNextPage: false },
            },
          },
        }),
      };
    });
    const out = await adapter.atlassianGoalByAri("ari:g1");
    expect(out.goal).toMatchObject({
      ari: "ari:g1",
      name: "Launch ERP",
      status: "on-track",
      ownerId: "user-owner",
      description: "Big goal",
      typeName: "Objective",
    });
    expect(out.hasMore).toBe(false);
    expect(seen[0]?.variables).toEqual({ id: "ari:g1" });
    expect(GOAL_BY_ARI_QUERY).toContain("atlassianGoalByAri");
    expect(() =>
      parseGoalDetail({ errors: [{ message: "err" }] }),
    ).toThrowError(/scopes were not granted/);
  });

  it("focusAreaChildren: sends the correct query and parses polymorphic nodes", async () => {
    const seen: { query: string; variables: Record<string, unknown> }[] = [];
    const {
      TeamworkGraphAdapter,
      FOCUS_AREA_CHILDREN_QUERY,
      parseFocusAreaChildren,
    } = await import("../../src/infra/teamworkGraphAdapter.js");
    const adapter = new TeamworkGraphAdapter(async (query, variables) => {
      seen.push({ query, variables });
      return {
        status: 200,
        json: async () => ({
          data: {
            focusAreaChildren: {
              edges: [
                {
                  node: {
                    __typename: "AtlassianGoal",
                    id: "ari:g2",
                    name: "Goal 2",
                    url: "https://x/g2",
                  },
                },
                {
                  node: {
                    __typename: "FocusFocusArea",
                    id: "ari:fa1",
                    displayName: "Focus Area 1",
                    url: "https://x/fa1",
                  },
                },
                {
                  node: {
                    __typename: "AtlassianProject",
                    id: "ari:p1",
                    name: "Project 1",
                    url: null,
                  },
                },
              ],
              pageInfo: { hasNextPage: true },
            },
          },
        }),
      };
    });
    const out = await adapter.focusAreaChildren("ari:fa0");
    expect(out.children).toHaveLength(3);
    expect(out.children[0]).toMatchObject({
      ari: "ari:g2",
      typeName: "AtlassianGoal",
      name: "Goal 2",
    });
    expect(out.children[1]).toMatchObject({
      ari: "ari:fa1",
      typeName: "FocusFocusArea",
      name: "Focus Area 1",
    });
    expect(out.children[2]).toMatchObject({
      ari: "ari:p1",
      typeName: "AtlassianProject",
      name: "Project 1",
    });
    expect(out.hasMore).toBe(true);
    expect(seen[0]?.variables).toEqual({ id: "ari:fa0" });
    expect(FOCUS_AREA_CHILDREN_QUERY).toContain("focusAreaChildren");
    expect(() =>
      parseFocusAreaChildren({ errors: [{ message: "err" }] }),
    ).toThrowError(/scopes were not granted/);
  });
});
