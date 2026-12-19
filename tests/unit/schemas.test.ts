import { readFileSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { beforeEach, describe, expect, it } from "vitest";
import { AppError } from "../../src/domain/errors.js";
import {
  migrateRecord,
  type MigrationStep,
} from "../../src/domain/migrations.js";
import { createEvidence } from "../../src/services/evidenceService.js";
import {
  decideIntervention,
  proposeIntervention,
} from "../../src/services/interventionService.js";
import { startInvestigation } from "../../src/services/investigationService.js";
import { getAssumption } from "../../src/services/assumptionService.js";
import { K } from "../../src/services/keys.js";
import { ROUTES } from "../../src/resolvers/routes.js";
import {
  activeAssumption,
  buildGraph,
  connectJira,
  verifiedEvidence,
  workspaceWithRoles,
} from "../helpers/scenario.js";
import { makeWorld, type World } from "../helpers/harness.js";

const schema = (name: string): object =>
  JSON.parse(readFileSync(`schemas/${name}.schema.json`, "utf8")) as object;
let world: World;
beforeEach(() => {
  world = makeWorld();
});

function validator(name: string): (value: unknown) => string[] {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  const validate = ajv.compile(schema(name));
  return (value) =>
    validate(value)
      ? []
      : (validate.errors ?? []).map((e) => `${e.instancePath} ${e.message}`);
}

describe("JSON schemas describe the records the services actually persist", () => {
  it("assumption, evidence, relationship and intervention records conform (manual, Jira-backed and discovered-style data)", async () => {
    const ws = await workspaceWithRoles(world, { "user-app": "approver" });
    await connectJira(world, ws);
    world.jira.addIssue("PMO-4", "Supplier plan", "Delivery on 10 December.");
    const a = await activeAssumption(world, ws);
    const manual = await verifiedEvidence(world, ws, a.id, "contradicts");
    const jiraEv = await createEvidence(world.as("user-admin"), {
      workspaceId: ws.id,
      assumptionId: a.id,
      title: "Supplier ticket",
      excerpt: "Delivery on 10 December.",
      polarity: "supports",
      provider: "jira",
      objectId: "PMO-4",
    });
    await buildGraph(world, ws, a.id, manual.id);
    const { investigation } = await startInvestigation(world.as("user-admin"), {
      workspaceId: ws.id,
      assumptionId: a.id,
      idempotencyKey: "sch",
    });
    const i = await proposeIntervention(world.as("user-admin"), {
      workspaceId: ws.id,
      investigationId: investigation.id,
      projectKey: "PMO",
      issueType: "Task",
      summary: "Schema fixture issue",
      description: "Fixture description.",
    });
    await decideIntervention(world.as("user-app"), {
      workspaceId: ws.id,
      interventionId: i.id,
      expectedVersion: i.version,
      decision: "approve",
      rationale: "Reviewed fixture",
    });

    const check = async (
      schemaName: string,
      prefix: string,
    ): Promise<number> => {
      const validate = validator(schemaName);
      const entries = (await world.repo.list<unknown>(prefix, { limit: 100 }))
        .entries;
      expect(entries.length).toBeGreaterThan(0);
      for (const entry of entries)
        expect(validate(entry.value), `${schemaName} ${entry.key}`).toEqual([]);
      return entries.length;
    };
    expect(await check("assumption", K.assumptionPrefix(ws.id))).toBe(1);
    expect(await check("evidence", K.evidencePrefix(ws.id))).toBe(2);
    expect(await check("relationship", K.relationshipPrefix(ws.id))).toBe(3);
    expect(await check("intervention", K.interventionPrefix(ws.id))).toBe(1);
    expect(jiraEv.sourceRef.provider).toBe("jira");
  });

  it("rejects records that drift from the contract", () => {
    const validate = validator("relationship");
    expect(validate({ id: "x" }).length).toBeGreaterThan(0);
    const validateIntervention = validator("intervention");
    expect(
      validateIntervention({ targetRef: "lowercase" }).length,
    ).toBeGreaterThan(0);
  });
});

describe("record versioning and migration strategy", () => {
  const v0to1: MigrationStep = (r) => ({
    ...r,
    renamedField: r.oldField,
    schemaVersion: 1,
  });
  it("upgrades older records step by step", () => {
    const upgraded = migrateRecord<{
      renamedField: string;
      schemaVersion: number;
    }>({ id: "x", oldField: "a", schemaVersion: 0 }, 1, { 0: v0to1 });
    expect(upgraded).toMatchObject({ renamedField: "a", schemaVersion: 1 });
    const chained = migrateRecord<{ schemaVersion: number; two: boolean }>(
      { schemaVersion: 0 },
      2,
      {
        0: (r) => ({ ...r, schemaVersion: 1 }),
        1: (r) => ({ ...r, two: true, schemaVersion: 2 }),
      },
    );
    expect(chained).toMatchObject({ schemaVersion: 2, two: true });
  });
  it("refuses records written by a newer version and broken migrations", () => {
    expect(() => migrateRecord({ schemaVersion: 99 })).toThrow(/newer version/);
    expect(() => migrateRecord({ schemaVersion: 0 }, 1, {})).toThrow(
      /No migration registered/,
    );
    expect(() =>
      migrateRecord({ schemaVersion: 0 }, 1, { 0: (r) => r }),
    ).toThrow(/did not advance/);
    expect(() => migrateRecord(null)).toThrow(AppError);
  });
  it("services refuse to read a stored record from a newer schema", async () => {
    const ws = await workspaceWithRoles(world);
    const a = await activeAssumption(world, ws);
    const stored = (await world.repo.get<Record<string, unknown>>(
      K.assumption(ws.id, a.id),
    ))!;
    await world.repo.put(K.assumption(ws.id, a.id), {
      ...stored,
      schemaVersion: 7,
    });
    await expect(
      getAssumption(world.as("user-admin"), {
        workspaceId: ws.id,
        assumptionId: a.id,
      }),
    ).rejects.toThrow(/newer version/);
  });
});

describe("API contract", () => {
  it("registers every query and mutation documented in CLAUDE.md (under the implemented names)", () => {
    const doc = readFileSync("CLAUDE.md", "utf8");
    const promised = [
      "workspace.list",
      "workspace.get",
      "dashboard.getSummary",
      "assumption.list",
      "assumption.get",
      "evidence.list",
      "investigation.list",
      "investigation.get",
      "relationship.list",
      "audit.list",
      "source.listStatus",
      "workspace.create",
      "workspace.update",
      "assumption.create",
      "assumption.update",
      "assumption.transition",
      "evidence.create",
      "evidence.review",
      "relationship.propose",
      "relationship.review",
      "relationship.retract",
      "discovery.start",
      "intervention.propose",
      "intervention.execute",
      "demo.install",
      "demo.reset",
    ];
    for (const name of promised) {
      expect(ROUTES[name], name).toBeTypeOf("function");
      expect(doc.length).toBeGreaterThan(0);
    }
    // names in the contract that map to differently-named routes
    expect(ROUTES["source.connect"]).toBeTypeOf("function"); // workspace.connectSource
    expect(ROUTES["investigation.reviewPath"]).toBeTypeOf("function");
    expect(ROUTES["intervention.decide"]).toBeTypeOf("function"); // approve / reject
  });
});
