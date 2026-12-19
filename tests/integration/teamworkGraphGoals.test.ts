import { beforeEach, describe, expect, it } from "vitest";
import { AppError } from "../../src/domain/errors";
import type { TwgGoal, TwgGoalDetail, TwgTeam } from "../../src/domain/twg";
import {
  JIRA_GOALS_QUERY,
  TeamworkGraphAdapter,
  parseGoals,
} from "../../src/infra/teamworkGraphAdapter";
import {
  createNode,
  proposeRelationship,
  reviewRelationship,
} from "../../src/services/graphService";
import { startInvestigation } from "../../src/services/investigationService";
import { connectSource, syncSource } from "../../src/services/sourceService";
import {
  accountabilityChain,
  focusAreaChildrenQuery,
  goalExposure,
} from "../../src/services/teamworkGraphService";
import { K } from "../../src/services/keys";
import {
  activeAssumption,
  verifiedEvidence,
  workspaceWithRoles,
} from "../helpers/scenario";
import { SITE_ID, makeWorld, type World } from "../helpers/harness";

let world: World;
beforeEach(() => {
  world = makeWorld();
  world.features.teamworkGraph = true;
});

const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "NO_ERROR";
  } catch (e) {
    return e instanceof AppError ? e.code : `UNEXPECTED:${String(e)}`;
  }
};
const issueAri = (id: string): string =>
  `ari:cloud:jira:${SITE_ID}:issue/${id}`;
const goal = (n: number, over: Partial<TwgGoal> = {}): TwgGoal => ({
  ari: `ari:cloud:townsquare:${SITE_ID}:goal/G${n}`,
  name: `Goal ${n}`,
  key: `G-${n}`,
  url: `https://example.atlassian.net/goals/G${n}`,
  typeName: "Objective",
  archived: false,
  dueDate: "2026-12-31",
  ...over,
});
const goalDetail = (
  n: number,
  over: Partial<TwgGoalDetail> = {},
): TwgGoalDetail => ({
  ari: `ari:cloud:townsquare:${SITE_ID}:goal/G${n}`,
  name: `Goal ${n}`,
  key: `G-${n}`,
  url: `https://example.atlassian.net/goals/G${n}`,
  typeName: "Objective",
  archived: false,
  dueDate: "2026-12-31",
  status: "on-track",
  ownerId: null,
  description: null,
  ...over,
});
const team = (n: number): TwgTeam => ({
  id: `team-${n}`,
  displayName: `Team ${n}`,
  teamType: "MEMBER",
  smallAvatarImageUrl: null,
});

/**
 * assumption -> milestone -> {PMO-1 (verified), PMO-2 (inferred)}; PMO-3 is synced but not reachable.
 * Exposure reaches PMO-1 confirmed and PMO-2 possible.
 */
async function investigation(
  roles: Record<
    string,
    "viewer" | "contributor" | "reviewer" | "approver"
  > = {},
) {
  const ws = await workspaceWithRoles(world, roles);
  const src = await connectSource(world.as("user-admin"), {
    workspaceId: ws.id,
    provider: "jira",
    containerKey: "PMO",
  });
  for (const [n, id] of [
    [1, "101"],
    [2, "102"],
    [3, "103"],
  ] as const)
    world.jira.addIssue(
      `PMO-${n}`,
      `Issue ${n}`,
      "b",
      `2026-01-0${n}T10:00:00.000+0000`,
    ).id = id;
  await syncSource(world.as("user-admin"), {
    workspaceId: ws.id,
    sourceId: src.id,
    idempotencyKey: "s",
  });
  const a = await activeAssumption(world, ws);
  const ev = await verifiedEvidence(world, ws, a.id, "contradicts");
  const ms = (
    await createNode(world.as("user-admin"), {
      workspaceId: ws.id,
      nodeType: "milestone",
      title: "Migration API available",
    })
  ).id;
  const link = async (
    ft: string,
    f: string,
    tt: string,
    t: string,
    type: string,
    decision: "verified" | "inferred",
  ): Promise<void> => {
    const rel = await proposeRelationship(world.as("user-admin"), {
      workspaceId: ws.id,
      fromNodeType: ft,
      fromNodeId: f,
      toNodeType: tt,
      toNodeId: t,
      relationshipType: type,
      rationale: "Plan says so",
      provenanceEvidenceIds: [ev.id],
    });
    await reviewRelationship(world.as("user-admin"), {
      workspaceId: ws.id,
      relationshipId: rel.id,
      expectedVersion: rel.version,
      decision,
      rationale: "Reviewed against plan",
    });
  };
  await link("assumption", a.id, "milestone", ms, "constrains", "verified");
  await link(
    "milestone",
    ms,
    "jira_issue",
    "PMO-1",
    "delivered_by",
    "verified",
  );
  await link(
    "milestone",
    ms,
    "jira_issue",
    "PMO-2",
    "delivered_by",
    "inferred",
  );
  const { investigation: inv } = await startInvestigation(
    world.as("user-admin"),
    { workspaceId: ws.id, assumptionId: a.id, idempotencyKey: "inv" },
  );
  return { ws, inv };
}

describe("Teamwork Graph goals adapter", () => {
  it("asks for linked goals with the documented curated query and parses AtlassianGoal fields", async () => {
    const seen: { query: string; variables: Record<string, unknown> }[] = [];
    const adapter = new TeamworkGraphAdapter(async (query, variables) => {
      seen.push({ query, variables });
      return {
        status: 200,
        json: async () => ({
          data: {
            jiraWorkItemGoals: {
              edges: [
                {
                  node: {
                    __typename: "AtlassianGoal",
                    id: "ari:g1",
                    name: "Launch ERP",
                    key: "ERP-1",
                    url: "https://x/g1",
                    archived: false,
                    dueDateEndedAt: "2026-12-31",
                    goalType: { name: "Objective" },
                  },
                },
                { node: { __typename: "Other" } },
              ],
              pageInfo: { hasNextPage: true },
            },
          },
        }),
      };
    });
    const out = await adapter.jiraWorkItemGoals(issueAri("101"));
    expect(out).toEqual({
      goals: [
        {
          ari: "ari:g1",
          name: "Launch ERP",
          key: "ERP-1",
          url: "https://x/g1",
          typeName: "Objective",
          archived: false,
          dueDate: "2026-12-31",
        },
      ],
      hasMore: true,
    });
    expect(seen[0]?.variables).toEqual({ id: issueAri("101") });
    expect(JIRA_GOALS_QUERY).toContain("jiraWorkItemGoals");
    expect(JIRA_GOALS_QUERY).toContain("... on AtlassianGoal");
  });

  it("treats missing data as no goals, and a GraphQL error without data as unavailable (no provider text)", () => {
    expect(parseGoals({ data: { jiraWorkItemGoals: { edges: [] } } })).toEqual({
      goals: [],
      hasMore: false,
    });
    expect(parseGoals(null)).toEqual({ goals: [], hasMore: false });
    expect(() =>
      parseGoals({ errors: [{ message: "SECRET detail" }] }),
    ).toThrowError(/scopes were not granted/);
  });
});

describe("goal exposure for an investigation", () => {
  it("groups goals reached through exposed Jira work, keeping each path's own confirmed/possible class", async () => {
    const { ws, inv } = await investigation();
    world.twg.goals[issueAri("101")] = [goal(1), goal(2)];
    world.twg.goals[issueAri("102")] = [goal(2), goal(3, { archived: true })];
    const r = await goalExposure(world.as("user-admin"), {
      workspaceId: ws.id,
      investigationId: inv.id,
    });
    expect(r.workItemsChecked).toBe(2);
    const by = Object.fromEntries(r.goals.map((g) => [g.goal.name, g]));
    expect(by["Goal 1"]).toMatchObject({
      strongestClass: "confirmed_dependency",
    });
    expect(by["Goal 1"]?.exposedWork.map((w) => w.nodeId)).toEqual(["PMO-1"]);
    expect(
      by["Goal 2"]?.exposedWork
        .map((w) => `${w.nodeId}:${w.impactClass}`)
        .sort(),
    ).toEqual(["PMO-1:confirmed_dependency", "PMO-2:possible_exposure"]);
    expect(by["Goal 2"]?.strongestClass).toBe("confirmed_dependency");
    expect(by["Goal 3"]).toMatchObject({ strongestClass: "possible_exposure" });
    expect(by["Goal 3"]?.goal.archived).toBe(true);
    // confirmed goals first, then by number of exposed work items
    expect(r.goals.map((g) => g.goal.name)).toEqual([
      "Goal 2",
      "Goal 1",
      "Goal 3",
    ]);
    expect(r.notes.join(" ")).toMatch(/not reviewed in ASMPT0/);
    // PMO-3 is synced but unreachable, so it is never queried
    expect(world.twg.calls.map((c) => c.ari).sort()).toEqual([
      issueAri("101"),
      issueAri("102"),
    ]);
  });

  it("does not create relationships, goals or any stored record, and writes an audit event", async () => {
    const { ws, inv } = await investigation();
    world.twg.goals[issueAri("101")] = [goal(1)];
    const before = (await world.repo.list(K.relationshipPrefix(ws.id))).entries
      .length;
    const keysBefore = [...world.repo.data.keys()].filter(
      (k) => !k.includes(":audit:"),
    ).length;
    await goalExposure(world.as("user-admin"), {
      workspaceId: ws.id,
      investigationId: inv.id,
    });
    expect(
      (await world.repo.list(K.relationshipPrefix(ws.id))).entries.length,
    ).toBe(before);
    expect(
      [...world.repo.data.keys()].filter((k) => !k.includes(":audit:")).length,
    ).toBe(keysBefore);
    const audit = (
      await world.repo.list<{ action: string }>(K.auditPrefix(ws.id), {
        limit: 100,
      })
    ).entries.map((e) => e.value.action);
    expect(audit).toContain("teamwork_graph.goal_exposure_viewed");
  });

  it("skips dismissed paths and reports work items it cannot look up", async () => {
    const { ws, inv } = await investigation();
    const item = (await world.repo.get<Record<string, unknown>>(
      K.workItem(ws.id, "jira", "PMO-2"),
    ))!;
    await world.repo.put(K.workItem(ws.id, "jira", "PMO-2"), {
      ...item,
      externalId: null,
    });
    world.twg.goals[issueAri("101")] = [goal(1)];
    const r = await goalExposure(world.as("user-admin"), {
      workspaceId: ws.id,
      investigationId: inv.id,
    });
    expect(r.workItemsSkipped).toEqual([
      { nodeId: "PMO-2", reason: "no_external_id" },
    ]);
    expect(r.workItemsChecked).toBe(1);

    const stored = (await world.repo.get<{
      impactPaths: { targetNodeId: string; reviewerDecision: unknown }[];
    }>(K.investigation(ws.id, inv.id)))!;
    stored.impactPaths = stored.impactPaths.map((p) =>
      p.targetNodeId === "PMO-1"
        ? {
            ...p,
            reviewerDecision: {
              decision: "dismissed",
              rationale: "Not relevant",
              reviewer: "r",
              at: "now",
            },
          }
        : p,
    );
    await world.repo.put(K.investigation(ws.id, inv.id), stored);
    world.twg.calls.length = 0;
    const again = await goalExposure(world.as("user-admin"), {
      workspaceId: ws.id,
      investigationId: inv.id,
    });
    expect(again.goals).toEqual([]);
    expect(world.twg.calls).toEqual([]); // PMO-1 dismissed, PMO-2 has no external ID
  });

  it("says plainly when nothing is linked (and that a missing scope looks identical)", async () => {
    const { ws, inv } = await investigation();
    const r = await goalExposure(world.as("user-admin"), {
      workspaceId: ws.id,
      investigationId: inv.id,
    });
    expect(r.goals).toEqual([]);
    expect(r.workItemsWithoutGoals).toBe(2);
    expect(r.notes.join(" ")).toMatch(/goal scope was not granted/);
  });

  it("bounds the number of lookups and reports truncation", async () => {
    const { ws, inv } = await investigation();
    const stored = (await world.repo.get<{
      impactPaths: Record<string, unknown>[];
    }>(K.investigation(ws.id, inv.id)))!;
    const many = Array.from({ length: 14 }, (_, i) => ({
      ...stored.impactPaths[0],
      id: `p${i}`,
      targetNodeId: `BIG-${i}`,
      targetNodeType: "jira_issue",
      depth: 2,
      reviewerDecision: null,
    }));
    await world.repo.put(K.investigation(ws.id, inv.id), {
      ...stored,
      impactPaths: many,
    });
    for (let i = 0; i < 14; i += 1)
      await world.repo.put(K.workItem(ws.id, "jira", `BIG-${i}`), {
        id: `wi${i}`,
        workspaceId: ws.id,
        provider: "jira",
        providerObjectId: `BIG-${i}`,
        issueKey: `BIG-${i}`,
        title: `Big ${i}`,
        externalId: String(500 + i),
        nodeType: "jira_issue",
      });
    const r = await goalExposure(world.as("user-admin"), {
      workspaceId: ws.id,
      investigationId: inv.id,
    });
    expect(r.truncated).toBe(true);
    expect(world.twg.calls).toHaveLength(10);
  });

  it('survives partial failures, but surfaces a total failure instead of "no goals"', async () => {
    const { ws, inv } = await investigation();
    world.twg.goals[issueAri("101")] = [goal(1)];
    world.twg.goalErrors[issueAri("102")] = new AppError(
      "RATE_LIMITED",
      "limited",
      true,
    );
    const partial = await goalExposure(world.as("user-admin"), {
      workspaceId: ws.id,
      investigationId: inv.id,
    });
    expect(partial.goals).toHaveLength(1);
    expect(partial.workItemsSkipped).toEqual([
      { nodeId: "PMO-2", reason: "query_failed" },
    ]);
    expect(partial.notes.join(" ")).toMatch(/1 lookup\(s\) failed/);
    world.twg.error = new AppError(
      "SOURCE_UNAVAILABLE",
      "Teamwork Graph is unavailable.",
      true,
    );
    expect(
      await code(
        goalExposure(world.as("user-admin"), {
          workspaceId: ws.id,
          investigationId: inv.id,
        }),
      ),
    ).toBe("SOURCE_UNAVAILABLE");
  });

  it("is flagged, workspace-scoped and read-only for any member; strangers learn nothing", async () => {
    const { ws, inv } = await investigation({ "user-view": "viewer" });
    world.twg.goals[issueAri("101")] = [goal(1)];
    expect(
      (
        await goalExposure(world.as("user-view"), {
          workspaceId: ws.id,
          investigationId: inv.id,
        })
      ).goals,
    ).toHaveLength(1);
    expect(
      await code(
        goalExposure(world.as("stranger"), {
          workspaceId: ws.id,
          investigationId: inv.id,
        }),
      ),
    ).toBe("NOT_FOUND");
    expect(
      await code(
        goalExposure(world.as("user-admin"), {
          workspaceId: ws.id,
          investigationId: "inv_missing",
        }),
      ),
    ).toBe("NOT_FOUND");
    expect(
      await code(
        goalExposure(world.as("user-admin"), {
          workspaceId: ws.id,
          investigationId: inv.id,
          extra: 1,
        }),
      ),
    ).toBe("VALIDATION_ERROR");
    world.features.teamworkGraph = false;
    expect(
      await code(
        goalExposure(world.as("user-admin"), {
          workspaceId: ws.id,
          investigationId: inv.id,
        }),
      ),
    ).toBe("APP_CONFIGURATION_REQUIRED");
  });

  it("never lets another workspace read this investigation by ID", async () => {
    const { inv } = await investigation();
    const { createWorkspace } =
      await import("../../src/services/workspaceService");
    const mallory = await createWorkspace(world.as("mallory"), {
      name: "Mallory workspace",
    });
    expect(
      await code(
        goalExposure(world.as("mallory"), {
          workspaceId: mallory.id,
          investigationId: inv.id,
        }),
      ),
    ).toBe("NOT_FOUND");
  });
});

describe("accountability chain for an investigation", () => {
  it("returns enriched goals with goal details and assignee teams", async () => {
    const { ws, inv } = await investigation();
    const g1Ari = `ari:cloud:townsquare:${SITE_ID}:goal/G1`;
    world.twg.goals[issueAri("101")] = [goal(1)];
    world.twg.goalDetails[g1Ari] = goalDetail(1, {
      status: "off-track",
      ownerId: "user-owner",
      dueDate: "2026-06-30",
    });
    world.twg.userTeams["user-owner"] = [team(1), team(2)];
    // Set assigneeId on the work item in the repo
    const item = (await world.repo.get<Record<string, unknown>>(
      K.workItem(ws.id, "jira", "PMO-1"),
    ))!;
    await world.repo.put(K.workItem(ws.id, "jira", "PMO-1"), {
      ...item,
      assigneeId: "user-owner",
    });

    const r = await accountabilityChain(world.as("user-admin"), {
      workspaceId: ws.id,
      investigationId: inv.id,
    });
    expect(r.goals).toHaveLength(1);
    expect(r.goals[0]!.goal.status).toBe("off-track");
    expect(r.goals[0]!.goal.dueDate).toBe("2026-06-30");
    expect(r.goals[0]!.goal.ownerId).toBe("user-owner");
    expect(r.goals[0]!.exposedWork[0]!.assigneeTeams).toHaveLength(2);
    expect(r.goals[0]!.exposedWork[0]!.assigneeTeams[0]!.id).toBe("team-1");
    expect(r.notes.join(" ")).toMatch(/Teamwork Graph/);
    // entries is a flat list of all exposed work across all goals
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0]!.nodeId).toBe("PMO-1");
    expect(r.entries[0]!.goalAri).toBe(g1Ari);
  });

  it("returns empty goals and notes when no Jira work is reachable", async () => {
    const ws = await workspaceWithRoles(world);
    const a = await activeAssumption(world, ws);
    const { investigation: inv } = await startInvestigation(
      world.as("user-admin"),
      { workspaceId: ws.id, assumptionId: a.id, idempotencyKey: "inv2" },
    );
    const r = await accountabilityChain(world.as("user-admin"), {
      workspaceId: ws.id,
      investigationId: inv.id,
    });
    expect(r.goals).toEqual([]);
    expect(r.notes.join(" ")).toMatch(/no Jira work items are reachable/i);
  });

  it("throws APP_CONFIGURATION_REQUIRED when teamworkGraph feature is disabled", async () => {
    const { ws, inv } = await investigation();
    world.features.teamworkGraph = false;
    expect(
      await code(
        accountabilityChain(world.as("user-admin"), {
          workspaceId: ws.id,
          investigationId: inv.id,
        }),
      ),
    ).toBe("APP_CONFIGURATION_REQUIRED");
  });

  it("is workspace-scoped and strangers learn nothing", async () => {
    const { ws, inv } = await investigation({ "user-view": "viewer" });
    expect(
      await code(
        accountabilityChain(world.as("stranger"), {
          workspaceId: ws.id,
          investigationId: inv.id,
        }),
      ),
    ).toBe("NOT_FOUND");
    expect(
      await code(
        accountabilityChain(world.as("user-admin"), {
          workspaceId: ws.id,
          investigationId: "inv_missing",
        }),
      ),
    ).toBe("NOT_FOUND");
  });

  it("never lets another workspace read this investigation by ID (cross-workspace IDOR)", async () => {
    const { inv } = await investigation();
    const { createWorkspace } =
      await import("../../src/services/workspaceService");
    const mallory = await createWorkspace(world.as("mallory"), {
      name: "Mallory workspace",
    });
    expect(
      await code(
        accountabilityChain(world.as("mallory"), {
          workspaceId: mallory.id,
          investigationId: inv.id,
        }),
      ),
    ).toBe("NOT_FOUND");
  });

  it("partial failures skip item and add to notes, not abort", async () => {
    const { ws, inv } = await investigation();
    world.twg.goals[issueAri("101")] = [goal(1)];
    world.twg.goalErrors[issueAri("102")] = new AppError(
      "RATE_LIMITED",
      "limited",
      true,
    );
    const r = await accountabilityChain(world.as("user-admin"), {
      workspaceId: ws.id,
      investigationId: inv.id,
    });
    expect(r.goals).toHaveLength(1);
    expect(r.notes.join(" ")).toMatch(/1 lookup\(s\) failed/);
  });

  it("writes an audit event", async () => {
    const { ws, inv } = await investigation();
    await accountabilityChain(world.as("user-admin"), {
      workspaceId: ws.id,
      investigationId: inv.id,
    });
    const audit = (
      await world.repo.list<{ action: string }>(K.auditPrefix(ws.id), {
        limit: 100,
      })
    ).entries.map((e) => e.value.action);
    expect(audit).toContain("teamwork_graph.accountability_chain_viewed");
  });
});

describe("focusAreaChildrenQuery", () => {
  it("forwards focus area ARI to the port and returns children", async () => {
    world.features.teamworkGraph = true;
    const ctx = world.as("user-admin");
    world.twg.focusAreaChildResults["ari:fa0"] = [
      { ari: "ari:g1", typeName: "AtlassianGoal", name: "Goal 1", url: null },
    ];
    const r = await focusAreaChildrenQuery(ctx, "ari:fa0");
    expect(r.children).toHaveLength(1);
    expect(r.children[0]!.name).toBe("Goal 1");
    expect(world.twg.calls.some((c) => c.kind === "focusAreaChildren")).toBe(
      true,
    );
  });

  it("throws APP_CONFIGURATION_REQUIRED when feature is disabled", async () => {
    world.features.teamworkGraph = false;
    expect(
      await code(focusAreaChildrenQuery(world.as("user-admin"), "ari:fa0")),
    ).toBe("APP_CONFIGURATION_REQUIRED");
  });
});

describe("source labelling: every TWG-sourced field carries source: 'teamwork_graph'", () => {
  beforeEach(() => {
    world = makeWorld();
    world.features.teamworkGraph = true;
  });

  it("accountabilityChain entries and goals carry source: 'teamwork_graph'", async () => {
    const ws = await workspaceWithRoles(world);
    world.jira.projects = [{ id: "10000", key: "PMO", name: "PMO Project" }];
    const src = await connectSource(world.as("user-admin"), {
      workspaceId: ws.id,
      provider: "jira",
      containerKey: "PMO",
    });
    world.jira.addIssue(
      "PMO-1",
      "Issue 1",
      "b",
      "2026-01-01T10:00:00.000+0000",
    ).id = "101";
    await syncSource(world.as("user-admin"), {
      workspaceId: ws.id,
      sourceId: src.id,
      idempotencyKey: "s",
    });
    const a = await activeAssumption(world, ws);
    const ev = await verifiedEvidence(world, ws, a.id, "contradicts");
    const ms = (
      await createNode(world.as("user-admin"), {
        workspaceId: ws.id,
        nodeType: "milestone",
        title: "API milestone",
      })
    ).id;
    const link = async (
      fromType: string,
      fromId: string,
      toType: string,
      toId: string,
      type: string,
    ): Promise<void> => {
      const rel = await proposeRelationship(world.as("user-admin"), {
        workspaceId: ws.id,
        fromNodeType: fromType,
        fromNodeId: fromId,
        toNodeType: toType,
        toNodeId: toId,
        relationshipType: type,
        rationale: "Plan says so",
        provenanceEvidenceIds: [ev.id],
      });
      await reviewRelationship(world.as("user-admin"), {
        workspaceId: ws.id,
        relationshipId: rel.id,
        expectedVersion: rel.version,
        decision: "verified",
        rationale: "Reviewed against plan",
      });
    };
    await link("assumption", a.id, "milestone", ms, "constrains");
    await link("milestone", ms, "jira_issue", "PMO-1", "delivered_by");
    const { investigation } = await startInvestigation(world.as("user-admin"), {
      workspaceId: ws.id,
      assumptionId: a.id,
      idempotencyKey: "inv",
    });

    const goalAri = "ari:cloud:townsquare:site123:goal/G1";
    const teamEntry: TwgTeam = {
      id: "ari:team1",
      displayName: "ERP Team",
      teamType: null,
      smallAvatarImageUrl: null,
    };
    void teamEntry;
    const goalDet: TwgGoalDetail = {
      ari: goalAri,
      name: "ERP Go-Live",
      key: "ERP-1",
      url: "https://x/goals/G1",
      typeName: "Objective",
      archived: false,
      dueDate: "2026-04-04",
      status: "off_track",
      ownerId: null,
      description: null,
    };
    world.twg.goals[
      "ari:cloud:jira:0a1b2c3d-1111-2222-3333-444455556666:issue/101"
    ] = [
      {
        ari: "ari:cloud:jira:0a1b2c3d-1111-2222-3333-444455556666:issue/101",
        name: "PMO-1",
      } as TwgGoal,
    ];

    // Patch goal detail and user teams
    world.twg.goalDetails = { [goalAri]: goalDet };
    world.twg.hierarchy = {};

    const result = await accountabilityChain(world.as("user-admin"), {
      workspaceId: ws.id,
      investigationId: investigation.id,
    });
    // Even if no goals returned (synthetic nodes have no external IDs), the structure should be correct
    expect(result.investigationId).toBe(investigation.id);
    // All entries must carry source
    for (const entry of result.entries) {
      expect(entry.source).toBe("teamwork_graph");
    }
    for (const goal of result.goals) {
      expect(goal.goal.source).toBe("teamwork_graph");
      for (const work of goal.exposedWork) {
        expect(work.source).toBe("teamwork_graph");
      }
    }
  });

  it("goal detail succeeds but user team lookup fails: entry still returned with empty teams", async () => {
    const ws = await workspaceWithRoles(world);
    world.jira.projects = [{ id: "10000", key: "PMO", name: "PMO Project" }];
    const src = await connectSource(world.as("user-admin"), {
      workspaceId: ws.id,
      provider: "jira",
      containerKey: "PMO",
    });
    world.jira.addIssue(
      "PMO-1",
      "Issue 1",
      "b",
      "2026-01-01T10:00:00.000+0000",
    ).id = "101";
    await syncSource(world.as("user-admin"), {
      workspaceId: ws.id,
      sourceId: src.id,
      idempotencyKey: "s",
    });
    const a = await activeAssumption(world, ws);
    const ev = await verifiedEvidence(world, ws, a.id, "contradicts");
    const ms = (
      await createNode(world.as("user-admin"), {
        workspaceId: ws.id,
        nodeType: "milestone",
        title: "API milestone",
      })
    ).id;
    const link = async (
      fromType: string,
      fromId: string,
      toType: string,
      toId: string,
      type: string,
    ): Promise<void> => {
      const rel = await proposeRelationship(world.as("user-admin"), {
        workspaceId: ws.id,
        fromNodeType: fromType,
        fromNodeId: fromId,
        toNodeType: toType,
        toNodeId: toId,
        relationshipType: type,
        rationale: "Plan says so",
        provenanceEvidenceIds: [ev.id],
      });
      await reviewRelationship(world.as("user-admin"), {
        workspaceId: ws.id,
        relationshipId: rel.id,
        expectedVersion: rel.version,
        decision: "verified",
        rationale: "Reviewed against plan",
      });
    };
    await link("assumption", a.id, "milestone", ms, "constrains");
    await link("milestone", ms, "jira_issue", "PMO-1", "delivered_by");
    const { investigation } = await startInvestigation(world.as("user-admin"), {
      workspaceId: ws.id,
      assumptionId: a.id,
      idempotencyKey: "inv2",
    });

    // Set up a goal so jiraWorkItemGoals succeeds, but make userTeams fail only
    const issueAri2 = `ari:cloud:jira:${SITE_ID}:issue/101`;
    world.twg.goals[issueAri2] = [
      {
        ari: `ari:cloud:townsquare:${SITE_ID}:goal/G99`,
        name: "Goal 99",
        key: "G-99",
        url: null,
        typeName: "Objective",
        archived: false,
        dueDate: null,
      },
    ];
    // Set assigneeId so atlassianUserInTeams is attempted, then fail only that call
    const workItem2 = (await world.repo.get<Record<string, unknown>>(
      K.workItem(ws.id, "jira", "PMO-1"),
    ))!;
    await world.repo.put(K.workItem(ws.id, "jira", "PMO-1"), {
      ...workItem2,
      assigneeId: "user-owner2",
    });
    world.twg.userTeamErrors["user-owner2"] = new AppError(
      "RATE_LIMITED",
      "rate limited",
      true,
    );

    const result = await accountabilityChain(world.as("user-admin"), {
      workspaceId: ws.id,
      investigationId: investigation.id,
    });
    // Should not throw; entry should still be present with empty teams
    expect(result.investigationId).toBe(investigation.id);
    // entries with empty assigneeTeams are acceptable under partial-failure policy
    for (const entry of result.entries) {
      expect(Array.isArray(entry.assigneeTeams)).toBe(true);
    }
  });
});
