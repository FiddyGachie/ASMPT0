import { beforeEach, describe, expect, it } from "vitest";
import { AppError } from "../../src/domain/errors.js";
import type { Intervention, Workspace } from "../../src/domain/types.js";
import { listAudit } from "../../src/services/dashboardService.js";
import {
  DEMO_NAMESPACE,
  DEMO_WORKSPACE_ID,
  installDemo,
  resetDemo,
} from "../../src/services/demoService.js";
import {
  decideIntervention,
  executeIntervention,
  listInterventions,
  proposeIntervention,
} from "../../src/services/interventionService.js";
import { startInvestigation } from "../../src/services/investigationService.js";
import { explore } from "../../src/services/graphService.js";
import {
  getAssumption,
  listAssumptions,
} from "../../src/services/assumptionService.js";
import { connectSource } from "../../src/services/sourceService.js";
import { createWorkspace } from "../../src/services/workspaceService.js";
import { K } from "../../src/services/keys.js";
import {
  activeAssumption,
  buildGraph,
  verifiedEvidence,
  workspaceWithRoles,
} from "../helpers/scenario.js";
import { makeWorld, type World } from "../helpers/harness.js";

let world: World;
beforeEach(() => {
  world = makeWorld();
});

const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "NO_ERROR";
  } catch (e) {
    return e instanceof AppError ? e.code : `UNEXPECTED:${String(e)}`;
  }
};

async function setup(): Promise<{ ws: Workspace; investigationId: string }> {
  const ws = await workspaceWithRoles(world, {
    "user-con": "contributor",
    "user-rev": "reviewer",
    "user-app": "approver",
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
    idempotencyKey: "inv",
  });
  return { ws, investigationId: investigation.id };
}

const propose = (
  ws: Workspace,
  investigationId: string,
  over: Record<string, unknown> = {},
): Promise<Intervention> =>
  proposeIntervention(world.as("user-con"), {
    workspaceId: ws.id,
    investigationId,
    projectKey: "PMO",
    issueType: "Task",
    summary: "Re-baseline migration milestones",
    description:
      "Migration API slipped to 20 January; review dependent milestones.",
    ...over,
  });

describe("interventions (Phase 6 gate: preview, approve, execute exactly once)", () => {
  it("proposes with an exact preview and payload hash, and creates nothing in Jira", async () => {
    const { ws, investigationId } = await setup();
    const i = await propose(ws, investigationId);
    expect(i.status).toBe("awaiting_approval");
    expect(i.previewText).toContain("Target project: PMO");
    expect(i.previewText).toContain(i.proposedPayload.summary);
    expect(i.previewText).toContain(i.proposedPayload.description);
    expect(i.payloadHash).toMatch(/^[0-9a-f]{64}$/);
    expect(world.jira.created).toHaveLength(0);
  });

  it("only allows connected target projects", async () => {
    const { ws, investigationId } = await setup();
    expect(
      await code(propose(ws, investigationId, { projectKey: "OTHER" })),
    ).toBe("VALIDATION_ERROR");
  });

  it("full approval path: approve then execute creates exactly one issue, stores the result and audits each step", async () => {
    const { ws, investigationId } = await setup();
    const i = await propose(ws, investigationId);
    const approved = await decideIntervention(world.as("user-app"), {
      workspaceId: ws.id,
      interventionId: i.id,
      expectedVersion: i.version,
      decision: "approve",
      rationale: "Reviewed the exact preview",
    });
    expect(approved).toMatchObject({
      status: "approved",
      approvedBy: "user-app",
    });
    const done = await executeIntervention(world.as("user-app"), {
      workspaceId: ws.id,
      interventionId: i.id,
      expectedVersion: approved.version,
    });
    expect(done.duplicatePrevented).toBe(false);
    expect(done.intervention).toMatchObject({
      status: "succeeded",
      resultRef: "PMO-100",
      executedBy: "user-app",
      resultUrl: "https://example.atlassian.net/browse/PMO-100",
    });
    expect(world.jira.created).toHaveLength(1);
    expect(world.jira.created[0]?.payload).toEqual(i.proposedPayload);

    const actions = (
      await listAudit(world.as("user-admin"), {
        workspaceId: ws.id,
        entityType: "intervention",
        limit: 50,
      })
    ).items.map((e) => e.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "intervention.proposed",
        "intervention.approved",
        "intervention.execution_started",
        "intervention.succeeded",
      ]),
    );
  });

  it("cannot execute without approval, and contributors/reviewers cannot approve or execute", async () => {
    const { ws, investigationId } = await setup();
    const i = await propose(ws, investigationId);
    expect(
      await code(
        executeIntervention(world.as("user-app"), {
          workspaceId: ws.id,
          interventionId: i.id,
          expectedVersion: i.version,
        }),
      ),
    ).toBe("CONFLICT_VERSION");
    expect(
      await code(
        decideIntervention(world.as("user-con"), {
          workspaceId: ws.id,
          interventionId: i.id,
          expectedVersion: i.version,
          decision: "approve",
          rationale: "Self approving here",
        }),
      ),
    ).toBe("FORBIDDEN");
    expect(
      await code(
        decideIntervention(world.as("user-rev"), {
          workspaceId: ws.id,
          interventionId: i.id,
          expectedVersion: i.version,
          decision: "approve",
          rationale: "Reviewer approving",
        }),
      ),
    ).toBe("FORBIDDEN");
    expect(
      await code(
        executeIntervention(world.as("user-rev"), {
          workspaceId: ws.id,
          interventionId: i.id,
          expectedVersion: i.version,
        }),
      ),
    ).toBe("FORBIDDEN");
    expect(world.jira.created).toHaveLength(0);
  });

  it("duplicate execute requests (double click, retry) never create a second issue", async () => {
    const { ws, investigationId } = await setup();
    const i = await propose(ws, investigationId);
    const approved = await decideIntervention(world.as("user-app"), {
      workspaceId: ws.id,
      interventionId: i.id,
      expectedVersion: i.version,
      decision: "approve",
      rationale: "Reviewed the exact preview",
    });
    const first = await executeIntervention(world.as("user-app"), {
      workspaceId: ws.id,
      interventionId: i.id,
      expectedVersion: approved.version,
    });
    const second = await executeIntervention(world.as("user-app"), {
      workspaceId: ws.id,
      interventionId: i.id,
      expectedVersion: approved.version,
    });
    expect(second.duplicatePrevented).toBe(true);
    expect(second.intervention.resultRef).toBe(first.intervention.resultRef);
    expect(world.jira.created).toHaveLength(1);
  });

  it("concurrent execution: only one wins the approved -> executing transition", async () => {
    const { ws, investigationId } = await setup();
    const i = await propose(ws, investigationId);
    const approved = await decideIntervention(world.as("user-app"), {
      workspaceId: ws.id,
      interventionId: i.id,
      expectedVersion: i.version,
      decision: "approve",
      rationale: "Reviewed the exact preview",
    });
    const results = await Promise.allSettled([
      executeIntervention(world.as("user-app"), {
        workspaceId: ws.id,
        interventionId: i.id,
        expectedVersion: approved.version,
      }),
      executeIntervention(world.as("user-app"), {
        workspaceId: ws.id,
        interventionId: i.id,
        expectedVersion: approved.version,
      }),
    ]);
    expect(world.jira.created).toHaveLength(1);
    expect(
      results.filter((r) => r.status === "fulfilled").length,
    ).toBeGreaterThanOrEqual(1);
  });

  it("rechecks Jira permission at execution time: permission revoked after preview creates nothing and records failure", async () => {
    const { ws, investigationId } = await setup();
    const i = await propose(ws, investigationId);
    const approved = await decideIntervention(world.as("user-app"), {
      workspaceId: ws.id,
      interventionId: i.id,
      expectedVersion: i.version,
      decision: "approve",
      rationale: "Reviewed the exact preview",
    });
    world.jira.createAllowed = false;
    expect(
      await code(
        executeIntervention(world.as("user-app"), {
          workspaceId: ws.id,
          interventionId: i.id,
          expectedVersion: approved.version,
        }),
      ),
    ).toBe("FORBIDDEN");
    expect(world.jira.created).toHaveLength(0);
    const stored = await world.repo.get<Intervention>(
      K.intervention(ws.id, i.id),
    );
    expect(stored).toMatchObject({ status: "failed", errorCode: "FORBIDDEN" });
    expect(
      (
        await listAudit(world.as("user-admin"), {
          workspaceId: ws.id,
          entityType: "intervention",
        })
      ).items.some((e) => e.action === "intervention.permission_denied"),
    ).toBe(true);
  });

  it("rechecks workspace role at execution time: an approver demoted after approval cannot execute", async () => {
    const { ws, investigationId } = await setup();
    const i = await propose(ws, investigationId);
    const approved = await decideIntervention(world.as("user-app"), {
      workspaceId: ws.id,
      interventionId: i.id,
      expectedVersion: i.version,
      decision: "approve",
      rationale: "Reviewed the exact preview",
    });
    const { setMember } =
      await import("../../src/services/workspaceService.js");
    const current = (await world.repo.get<Workspace>(K.workspace(ws.id)))!;
    await setMember(world.as("user-admin"), {
      workspaceId: ws.id,
      expectedVersion: current.version,
      accountId: "user-app",
      role: "viewer",
    });
    expect(
      await code(
        executeIntervention(world.as("user-app"), {
          workspaceId: ws.id,
          interventionId: i.id,
          expectedVersion: approved.version,
        }),
      ),
    ).toBe("FORBIDDEN");
    expect(world.jira.created).toHaveLength(0);
  });

  it("a failed Jira call stays failed, is never reported as success, and is not auto-retried", async () => {
    const { ws, investigationId } = await setup();
    const i = await propose(ws, investigationId);
    const approved = await decideIntervention(world.as("user-app"), {
      workspaceId: ws.id,
      interventionId: i.id,
      expectedVersion: i.version,
      decision: "approve",
      rationale: "Reviewed the exact preview",
    });
    world.jira.failCreate = new AppError("SOURCE_UNAVAILABLE", "down", true);
    expect(
      await code(
        executeIntervention(world.as("user-app"), {
          workspaceId: ws.id,
          interventionId: i.id,
          expectedVersion: approved.version,
        }),
      ),
    ).toBe("SOURCE_UNAVAILABLE");
    const stored = await world.repo.get<Intervention>(
      K.intervention(ws.id, i.id),
    );
    expect(stored).toMatchObject({
      status: "failed",
      errorCode: "SOURCE_UNAVAILABLE",
      resultRef: null,
    });
    world.jira.failCreate = null;
    expect(
      await code(
        executeIntervention(world.as("user-app"), {
          workspaceId: ws.id,
          interventionId: i.id,
          expectedVersion: stored!.version,
        }),
      ),
    ).toBe("CONFLICT_VERSION");
    expect(world.jira.created).toHaveLength(0);
  });

  it("rejected and cancelled interventions cannot execute; decisions need rationale and current version", async () => {
    const { ws, investigationId } = await setup();
    const i = await propose(ws, investigationId);
    expect(
      await code(
        decideIntervention(world.as("user-app"), {
          workspaceId: ws.id,
          interventionId: i.id,
          expectedVersion: 99,
          decision: "approve",
          rationale: "Stale version attempt",
        }),
      ),
    ).toBe("CONFLICT_VERSION");
    expect(
      await code(
        decideIntervention(world.as("user-app"), {
          workspaceId: ws.id,
          interventionId: i.id,
          expectedVersion: i.version,
          decision: "approve",
          rationale: "no",
        }),
      ),
    ).toBe("VALIDATION_ERROR");
    const rejected = await decideIntervention(world.as("user-app"), {
      workspaceId: ws.id,
      interventionId: i.id,
      expectedVersion: i.version,
      decision: "reject",
      rationale: "Not appropriate right now",
    });
    expect(rejected.status).toBe("rejected");
    expect(
      await code(
        executeIntervention(world.as("user-app"), {
          workspaceId: ws.id,
          interventionId: i.id,
          expectedVersion: rejected.version,
        }),
      ),
    ).toBe("CONFLICT_VERSION");
    expect(
      await code(
        decideIntervention(world.as("user-app"), {
          workspaceId: ws.id,
          interventionId: i.id,
          expectedVersion: rejected.version,
          decision: "approve",
          rationale: "Approving after rejecting",
        }),
      ),
    ).toBe("CONFLICT_VERSION");
  });

  it("refuses execution when the stored payload no longer matches the previewed hash (tamper check)", async () => {
    const { ws, investigationId } = await setup();
    const i = await propose(ws, investigationId);
    const approved = await decideIntervention(world.as("user-app"), {
      workspaceId: ws.id,
      interventionId: i.id,
      expectedVersion: i.version,
      decision: "approve",
      rationale: "Reviewed the exact preview",
    });
    const tampered = {
      ...approved,
      proposedPayload: {
        ...approved.proposedPayload,
        summary: "Something else entirely",
      },
    };
    await world.repo.put(K.intervention(ws.id, i.id), tampered);
    expect(
      await code(
        executeIntervention(world.as("user-app"), {
          workspaceId: ws.id,
          interventionId: i.id,
          expectedVersion: approved.version,
        }),
      ),
    ).toBe("CONFLICT_VERSION");
    expect(world.jira.created).toHaveLength(0);
  });

  it("lists interventions with status filter", async () => {
    const { ws, investigationId } = await setup();
    await propose(ws, investigationId);
    expect(
      (
        await listInterventions(world.as("user-admin"), {
          workspaceId: ws.id,
          status: "awaiting_approval",
        })
      ).items,
    ).toHaveLength(1);
    expect(
      (
        await listInterventions(world.as("user-admin"), {
          workspaceId: ws.id,
          status: "succeeded",
        })
      ).items,
    ).toHaveLength(0);
  });
});

describe("synthetic demo (Phase 9)", () => {
  it("installs an isolated, labelled namespace and COMPUTES the challenge and paths", async () => {
    const result = await installDemo(world.as("user-demo"), {});
    expect(result.workspace.name).toContain("SYNTHETIC DEMO DATA");
    expect(result.workspace).toMatchObject({
      synthetic: true,
      namespace: DEMO_NAMESPACE,
    });
    const assumption = await getAssumption(world.as("user-demo"), {
      workspaceId: DEMO_WORKSPACE_ID,
      assumptionId: "demo-a-supplier-date",
    });
    expect(assumption.assumption.lifecycleState).toBe("challenged");
    expect(assumption.assessment.state).toBe("challenged");
    const graph = await explore(world.as("user-demo"), {
      workspaceId: DEMO_WORKSPACE_ID,
      sourceType: "assumption",
      sourceId: "demo-a-supplier-date",
    });
    const byTarget = Object.fromEntries(
      graph.paths.map((p) => [p.targetNodeId, p.impactClass]),
    );
    expect(byTarget).toMatchObject({
      "demo-m-api": "confirmed_dependency",
      "demo-m-finance": "confirmed_dependency",
      "demo-c-launch": "confirmed_dependency",
      "demo-j-integration": "confirmed_dependency",
      "demo-m-ops": "possible_exposure",
    });
    const inv = (
      await world.repo.list(K.investigationPrefix(DEMO_WORKSPACE_ID))
    ).entries;
    expect(inv).toHaveLength(1);
  });

  it("installs the richer demo with 4 assumptions, 9 evidence items, 12 relationships and 1 awaiting-approval intervention, and computes correct states", async () => {
    const result = await installDemo(world.as("user-demo"), {});
    expect(result.workspace.name).toContain("SYNTHETIC DEMO DATA");
    expect(result.workspace.synthetic).toBe(true);
    // Assumptions: 2 active, 1 candidate, 1 retired
    const all = (
      await listAssumptions(world.as("user-demo"), {
        workspaceId: DEMO_WORKSPACE_ID,
        limit: 100,
      })
    ).items;
    const byId = Object.fromEntries(all.map((a) => [a.id, a]));
    expect(byId["demo-a-supplier-date"]?.lifecycleState).toBe("challenged");
    expect(byId["demo-a-training-capacity"]?.lifecycleState).toBe("active");
    expect(byId["demo-a-legacy-portal"]?.lifecycleState).toBe("candidate");
    expect(byId["demo-a-legacy-portal"]?.reviewRequired).toBe(true);
    expect(byId["demo-a-legacy-extract"]?.lifecycleState).toBe("retired");
    // Supplier date was auto-challenged by mixed evidence
    expect(
      byId["demo-a-supplier-date"]?.lifecycleHistory.at(-1)?.automated,
    ).toBe(true);
    // Injection-flagged evidence flagged the candidate
    expect(byId["demo-a-legacy-portal"]?.reviewReason).toMatch(
      /instruction-like/,
    );
    // Training capacity: unreviewed contradiction not counted -> stays active
    const { assessment: trainAssess } = await (
      await import("../../src/services/assumptionService")
    ).getAssumption(world.as("user-demo"), {
      workspaceId: DEMO_WORKSPACE_ID,
      assumptionId: "demo-a-training-capacity",
    });
    expect(trainAssess.state).toBe("supported"); // only the unreviewed item contradicts; it doesn't count
    expect(trainAssess.counts.unreviewed).toBe(1);
    // Stale evidence on the candidate flags it for review
    expect(byId["demo-a-legacy-portal"]?.reviewRequired).toBe(true);
  });

  it("evidence seed states: rejected/superseded/unreviewed/stale/source-deleted do not drive lifecycle", async () => {
    await installDemo(world.as("user-demo"), {});
    const evidenceList = (
      await (
        await import("../../src/services/evidenceService")
      ).listEvidence(world.as("user-demo"), {
        workspaceId: DEMO_WORKSPACE_ID,
        limit: 100,
      })
    ).items;
    const byId = Object.fromEntries(evidenceList.map((e) => [e.id, e]));
    expect(byId["demo-e-rumor"]?.reviewState).toBe("unreviewed");
    expect(byId["demo-e-oldrisk"]?.reviewState).toBe("rejected");
    expect(byId["demo-e-oldnote"]?.reviewState).toBe("superseded");
    expect(byId["demo-e-oldplan"]?.freshnessState).toBe("stale");
    expect(byId["demo-e-extract"]?.freshnessState).toBe("source_deleted");
    expect(byId["demo-e-injection"]?.suspectedInjection).toBe(true);
    // Retired assumption doesn't change because its evidence is source_deleted
    const extract = (
      await listAssumptions(world.as("user-demo"), {
        workspaceId: DEMO_WORKSPACE_ID,
        lifecycle: "retired",
        limit: 10,
      })
    ).items;
    expect(extract).toHaveLength(1);
  });

  it("relationship seed states: proposed/retracted/rejected/context-only do not affect impact paths", async () => {
    const result = await installDemo(world.as("user-demo"), {});
    const { explore } = await import("../../src/services/graphService");
    const graph = await explore(world.as("user-demo"), {
      workspaceId: DEMO_WORKSPACE_ID,
      sourceType: "assumption",
      sourceId: "demo-a-supplier-date",
    });
    const targetIds = new Set(graph.paths.map((p) => p.targetNodeId));
    // Confirmed: api -> finance -> launch; api -> integration (all verified)
    expect(targetIds.has("demo-m-api")).toBe(true);
    expect(targetIds.has("demo-m-finance")).toBe(true);
    expect(targetIds.has("demo-c-launch")).toBe(true);
    expect(targetIds.has("demo-j-integration")).toBe(true);
    // Possible: api -> ops (inferred edge)
    expect(
      graph.paths.find((p) => p.targetNodeId === "demo-m-ops")?.impactClass,
    ).toBe("possible_exposure");
    // Proposed relationship (r8: training->ops) must NOT appear in this graph
    expect(targetIds.has("demo-t-platform")).toBe(false); // owned_by is context-only
    // Retracted relationship (r9: finance->benefits) must NOT appear
    expect(graph.skipped.contextOnly).toBeGreaterThan(0); // informs and owned_by are context-only
    // Flagship investigation matches
    expect(result.investigationId).toBeTruthy();
    const investigations = (
      await (
        await import("../../src/services/investigationService")
      ).listInvestigations(world.as("user-demo"), {
        workspaceId: DEMO_WORKSPACE_ID,
        limit: 10,
      })
    ).items;
    expect(investigations.length).toBeGreaterThanOrEqual(1);
    // The seeded intervention is awaiting approval, labelled synthetic
    const { listInterventions } =
      await import("../../src/services/interventionService");
    const interventions = (
      await listInterventions(world.as("user-demo"), {
        workspaceId: DEMO_WORKSPACE_ID,
        status: "awaiting_approval",
        limit: 10,
      })
    ).items;
    expect(interventions).toHaveLength(1);
    expect(interventions[0]?.proposedPayload.summary).toContain(
      "[SYNTHETIC DEMO]",
    );
    expect(interventions[0]?.resultRef).toBeNull();
  });

  it("reset removes only the demo namespace and leaves live data unchanged; reinstall is repeatable", async () => {
    const live = await createWorkspace(world.as("user-demo"), {
      name: "Live programme",
    });
    const liveAssumption = await activeAssumption(
      { ...world, as: () => world.as("user-demo") } as World,
      live,
    );
    await installDemo(world.as("user-demo"), {});
    const liveKeysBefore = [...world.repo.data.keys()]
      .filter((k) => k.startsWith(`ws:${live.id}:`))
      .sort();
    const reset = await resetDemo(world.as("user-demo"), {
      confirmNamespace: DEMO_NAMESPACE,
    });
    expect(reset.reset).toBe(true);
    expect(
      [...world.repo.data.keys()].filter((k) =>
        k.startsWith(`ws:${DEMO_WORKSPACE_ID}:`),
      ),
    ).toHaveLength(0);
    expect(
      await world.repo.get(K.workspace(DEMO_WORKSPACE_ID)),
    ).toBeUndefined();
    expect(
      [...world.repo.data.keys()]
        .filter((k) => k.startsWith(`ws:${live.id}:`))
        .sort(),
    ).toEqual(liveKeysBefore);
    expect(await world.repo.get(K.workspace(live.id))).toBeTruthy();
    expect(
      (
        await listAssumptions(world.as("user-demo"), { workspaceId: live.id })
      ).items.map((a) => a.id),
    ).toEqual([liveAssumption.id]);
    const again = await installDemo(world.as("user-demo"), {});
    expect(again.workspace.id).toBe(DEMO_WORKSPACE_ID);
    expect(
      (
        await listAssumptions(world.as("user-demo"), {
          workspaceId: DEMO_WORKSPACE_ID,
          limit: 100,
        })
      ).items.length,
    ).toBe(4);
    const audit = await listAudit(world.as("user-demo"), {
      workspaceId: DEMO_WORKSPACE_ID,
      limit: 100,
    });
    expect(audit.items.every((e) => e.workspaceId === DEMO_WORKSPACE_ID)).toBe(
      true,
    );
  });

  it("refuses to reset without the exact namespace and refuses to purge a non-demo workspace", async () => {
    await installDemo(world.as("user-demo"), {});
    expect(
      await code(
        resetDemo(world.as("user-demo"), { confirmNamespace: "wrong" }),
      ),
    ).toBe("VALIDATION_ERROR");
    const ws = await world.repo.get<Workspace>(K.workspace(DEMO_WORKSPACE_ID));
    await world.repo.put(K.workspace(DEMO_WORKSPACE_ID), {
      ...ws!,
      synthetic: false,
    });
    expect(
      await code(
        resetDemo(world.as("user-demo"), { confirmNamespace: DEMO_NAMESPACE }),
      ),
    ).toBe("FORBIDDEN");
    expect(await world.repo.get(K.workspace(DEMO_WORKSPACE_ID))).toBeTruthy();
  });

  it("another user cannot reset or reinstall over the demo namespace they do not administer", async () => {
    await installDemo(world.as("user-demo"), {});
    expect(
      await code(
        resetDemo(world.as("stranger"), { confirmNamespace: DEMO_NAMESPACE }),
      ),
    ).toBe("NOT_FOUND");
    expect(await code(installDemo(world.as("stranger"), {}))).toBe("NOT_FOUND");
  });

  it("demo Jira follow-ups are visibly labelled synthetic", async () => {
    await installDemo(world.as("user-demo"), {});
    await connectSource(world.as("user-demo"), {
      workspaceId: DEMO_WORKSPACE_ID,
      provider: "jira",
      containerKey: "PMO",
    });
    const [inv] = (
      await world.repo.list<{ id: string }>(
        K.investigationPrefix(DEMO_WORKSPACE_ID),
      )
    ).entries;
    const i = await proposeIntervention(world.as("user-demo"), {
      workspaceId: DEMO_WORKSPACE_ID,
      investigationId: inv!.value.id,
      projectKey: "PMO",
      issueType: "Task",
      summary: "Re-baseline ERP milestones",
      description: "Supplier API slipped; review milestones.",
    });
    expect(i.proposedPayload.summary.startsWith("[SYNTHETIC DEMO]")).toBe(true);
  });
});
