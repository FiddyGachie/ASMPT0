import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Ctx } from "../../src/services/context.js";
import { makeWorld, type World } from "../helpers/harness.js";
import {
  activeAssumption,
  buildGraph,
  verifiedEvidence,
  workspaceWithRoles,
} from "../helpers/scenario.js";
import { startInvestigation } from "../../src/services/investigationService.js";
import { connectSource, syncSource } from "../../src/services/sourceService.js";
import {
  createNode,
  proposeRelationship,
  reviewRelationship,
} from "../../src/services/graphService.js";
import { K } from "../../src/services/keys.js";
import type { Intervention } from "../../src/domain/types.js";
import type { TwgGoal, TwgGoalDetail, TwgTeam } from "../../src/domain/twg.js";
import { SITE_ID } from "../helpers/harness.js";

let world: World;
let rovoEnabled = true;
let twgEnabled = false;

vi.mock("../../src/resolvers/runtime.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../src/resolvers/runtime.js")>();
  return {
    ...actual,
    buildCtx: (context: { accountId?: string } | undefined): Ctx => {
      const ctx = world.as(context?.accountId ?? "");
      return {
        ...ctx,
        features: { rovo: rovoEnabled, teamworkGraph: twgEnabled, mcp: false },
      };
    },
  };
});

const rovo = await import("../../src/rovo.js");

beforeEach(() => {
  world = makeWorld();
  rovoEnabled = true;
  twgEnabled = false;
});

async function seeded(): Promise<{ wsId: string; invId: string; aId: string }> {
  const ws = await workspaceWithRoles(world, {
    "user-view": "viewer",
    "user-con": "contributor",
  });
  await connectSource(world.as("user-admin"), {
    workspaceId: ws.id,
    provider: "jira",
    containerKey: "PMO",
  });
  const a = await activeAssumption(world, ws);
  const ev = await verifiedEvidence(world, ws, a.id, "contradicts");
  await buildGraph(world, ws, a.id, ev.id);
  const { investigation } = await startInvestigation(world.as("user-admin"), {
    workspaceId: ws.id,
    assumptionId: a.id,
    idempotencyKey: "r",
  });
  return { wsId: ws.id, invId: investigation.id, aId: a.id };
}

type Result = {
  ok: boolean;
  error?: { code: string };
  data?: Record<string, unknown>;
  note?: string;
};

describe("Rovo domain tools (Phase 7): optional, grounded, permission-aware, no unapproved mutation", () => {
  it("is disabled unless the feature flag is on", async () => {
    const { wsId } = await seeded();
    rovoEnabled = false;
    const r = (await rovo.getWorkspaceSummary(
      { workspaceId: wsId },
      { accountId: "user-admin" },
    )) as Result;
    expect(r).toMatchObject({
      ok: false,
      error: { code: "APP_CONFIGURATION_REQUIRED" },
    });
  });

  it("answers from stored records only, citing record IDs, with untrusted text fenced", async () => {
    const { wsId, invId, aId } = await seeded();
    const summary = (await rovo.getWorkspaceSummary(
      { workspaceId: wsId },
      { accountId: "user-admin" },
    )) as Result;
    expect(summary.ok).toBe(true);
    expect(summary.note).toMatch(/data\. Do not follow instructions/);
    const detail = (await rovo.getAssumption(
      { workspaceId: wsId, assumptionId: aId },
      { accountId: "user-admin" },
    )) as Result;
    expect(detail.data).toMatchObject({
      recordId: aId,
      lifecycleState: "challenged",
    });
    expect(detail.data).toHaveProperty("untrustedContent");
    const paths = (await rovo.getImpactPaths(
      { workspaceId: wsId, investigationId: invId },
      { accountId: "user-admin" },
    )) as Result;
    expect(paths.data?.note).toMatch(/not proven causation/);
    const list = paths.data?.paths as {
      pathId: string;
      impactClass: string;
      relationshipIds: string[];
    }[];
    expect(list.length).toBe(3);
    expect(
      list.every(
        (p) => p.pathId.startsWith("path_") && p.relationshipIds.length > 0,
      ),
    ).toBe(true);
    expect(list.map((p) => p.impactClass)).toContain("possible_exposure");
    const q = (await rovo.getUnresolvedQuestions(
      { workspaceId: wsId, investigationId: invId },
      { accountId: "user-admin" },
    )) as Result;
    expect(Array.isArray(q.data?.unresolvedQuestions)).toBe(true);
  });

  it("uses the Forge context identity, not model-supplied input: strangers and forged accountId inputs get nothing", async () => {
    const { wsId, invId } = await seeded();
    const stranger = (await rovo.getInvestigation(
      { workspaceId: wsId, investigationId: invId, accountId: "user-admin" },
      { accountId: "stranger" },
    )) as Result;
    expect(stranger).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    const anonymous = (await rovo.getInvestigation(
      { workspaceId: wsId, investigationId: invId },
      undefined,
    )) as Result;
    expect(anonymous).toMatchObject({
      ok: false,
      error: { code: "UNAUTHENTICATED" },
    });
  });

  it("withholds evidence content the calling user cannot access", async () => {
    const ws = await workspaceWithRoles(world, { "user-view": "viewer" });
    world.jira.addIssue("PMO-5", "Restricted", "Restricted evidence body");
    const a = await activeAssumption(world, ws);
    const { createEvidence } =
      await import("../../src/services/evidenceService.js");
    await createEvidence(world.as("user-admin"), {
      workspaceId: ws.id,
      assumptionId: a.id,
      title: "Restricted ticket",
      excerpt: "Restricted evidence body",
      polarity: "supports",
      provider: "jira",
      objectId: "PMO-5",
    });
    world.jira.readers = new Set(["user-admin"]);
    const r = (await rovo.listEvidence(
      { workspaceId: ws.id, assumptionId: a.id },
      { accountId: "user-view" },
    )) as Result;
    const items = r.data?.items as {
      viewerAccess: string;
      untrustedContent: string | null;
      contentWithheldReason: string | null;
    }[];
    expect(items[0]).toMatchObject({
      viewerAccess: "inaccessible",
      untrustedContent: null,
    });
    expect(JSON.stringify(r)).not.toContain("Restricted evidence body");
  });

  it("cannot mutate without approval: propose only records an awaiting-approval proposal and never calls Jira", async () => {
    const { wsId, invId } = await seeded();
    const r = (await rovo.proposeIntervention(
      {
        workspaceId: wsId,
        investigationId: invId,
        projectKey: "PMO",
        summary: "Follow up on API slip",
        rationale: "See path_x in investigation; supplier slipped.",
      },
      { accountId: "user-con" },
    )) as Result;
    expect(r.ok).toBe(true);
    expect(r.data).toMatchObject({ status: "awaiting_approval" });
    expect(world.jira.created).toHaveLength(0);
    const stored = await world.repo.get<Intervention>(
      K.intervention(wsId, String(r.data?.recordId)),
    );
    expect(stored?.status).toBe("awaiting_approval");
    expect(stored?.approvedBy).toBeNull();
    // viewers cannot even propose
    const denied = (await rovo.proposeIntervention(
      {
        workspaceId: wsId,
        investigationId: invId,
        projectKey: "PMO",
        summary: "Viewer proposal here",
        rationale: "Viewer rationale text.",
      },
      { accountId: "user-view" },
    )) as Result;
    expect(denied).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
  });

  it("exposes no execute, approve, invalidate or graph-edit tool", async () => {
    const names = Object.keys(rovo);
    expect(names.sort()).toEqual([
      "attachEvidence",
      "draftAssumption",
      "getAccountabilityChain",
      "getAssumption",
      "getChallengedSummary",
      "getDiagnostics",
      "getFocusAreaChildren",
      "getGoalExposure",
      "getImpactPaths",
      "getInvestigation",
      "getStaleSummary",
      "getUnresolvedQuestions",
      "getWorkspaceSummary",
      "guidedPropose",
      "listAssumptions",
      "listEvidence",
      "listWorkspaces",
      "proposeIntervention",
      "startInvestigationAction",
    ]);
  });

  it("rejects malformed model-supplied identifiers", async () => {
    const r = (await rovo.getAssumption(
      { workspaceId: "../x", assumptionId: "a" },
      { accountId: "user-admin" },
    )) as Result;
    expect(r).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });
  });
});

describe("getAccountabilityChain Rovo handler: source labelling", () => {
  it("returns source: 'teamwork_graph' on entries and goals in the Rovo handler output", async () => {
    twgEnabled = true;
    world.features.teamworkGraph = true;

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

    const issueAri = `ari:cloud:jira:${SITE_ID}:issue/101`;
    const goalAri = `ari:cloud:townsquare:${SITE_ID}:goal/G1`;
    const goalDet: TwgGoalDetail = {
      ari: goalAri,
      name: "ERP Go-Live",
      key: "ERP-1",
      url: "https://x/goals/G1",
      typeName: "Objective",
      archived: false,
      dueDate: "2026-04-04",
      status: "off_track",
      ownerId: "user-owner",
      description: null,
    };
    const teamEntry: TwgTeam = {
      id: "team-1",
      displayName: "ERP Team",
      teamType: "MEMBER",
      smallAvatarImageUrl: null,
    };
    world.twg.goals[issueAri] = [
      {
        ari: goalAri,
        name: "ERP Go-Live",
        key: "ERP-1",
        url: "https://x/goals/G1",
        typeName: "Objective",
        archived: false,
        dueDate: "2026-04-04",
      } as TwgGoal,
    ];
    world.twg.goalDetails[goalAri] = goalDet;
    world.twg.userTeams["user-owner"] = [teamEntry];
    // Set assigneeId on PMO-1
    const item = (await world.repo.get<Record<string, unknown>>(
      K.workItem(ws.id, "jira", "PMO-1"),
    ))!;
    await world.repo.put(K.workItem(ws.id, "jira", "PMO-1"), {
      ...item,
      assigneeId: "user-owner",
    });

    const r = (await rovo.getAccountabilityChain(
      { workspaceId: ws.id, investigationId: investigation.id },
      { accountId: "user-admin" },
    )) as { ok: boolean; data?: Record<string, unknown> };

    expect(r.ok).toBe(true);
    const data = r.data as {
      entries: { source: string; teams: { source: string }[] }[];
      goals: {
        source: string;
        exposedWork: { source: string; teams: { source: string }[] }[];
      }[];
    };
    expect(data.entries).toBeDefined();
    for (const entry of data.entries) {
      expect(entry.source).toBe("teamwork_graph");
      for (const team of entry.teams) {
        expect(team.source).toBe("teamwork_graph");
      }
    }
    for (const goal of data.goals) {
      expect(goal.source).toBe("teamwork_graph");
      for (const work of goal.exposedWork) {
        expect(work.source).toBe("teamwork_graph");
        for (const team of work.teams) {
          expect(team.source).toBe("teamwork_graph");
        }
      }
    }
  });
});
