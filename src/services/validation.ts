import { z, type ZodTypeAny } from "zod";
import { AppError } from "../domain/errors";
import { RELATIONSHIP_POLICIES } from "../domain/graph";

const trimmed = (min: number, max: number) =>
  z.string().trim().min(min).max(max);
export const idString = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[A-Za-z0-9_.:-]+$/);
const cursor = z.string().max(2000).nullish();
const limit = z.number().int().min(1).max(100).optional();
const version = z.number().int().min(1);

export const DEPARTMENTS = [
  "PMO",
  "Transformation",
  "Procurement",
  "Finance",
  "IT",
  "Compliance",
  "Operations",
] as const;
export const NODE_TYPES = [
  "assumption",
  "evidence",
  "decision",
  "commitment",
  "milestone",
  "workstream_team",
  "jira_issue",
  "confluence_page",
] as const;
const nodeType = z.enum(NODE_TYPES);
const role = z.enum(["viewer", "contributor", "reviewer", "approver", "admin"]);
const isoDate = z
  .string()
  .max(40)
  .refine((v) => !Number.isNaN(Date.parse(v)), "Invalid date");
const httpUrl = z.string().max(2000).url();

const paged = { cursor, limit };

export const schemas = {
  workspaceCreate: z
    .object({
      name: trimmed(3, 120),
      description: z.string().max(2000).optional().default(""),
      timezone: z.string().max(100).optional().default("UTC"),
    })
    .strict(),
  workspaceId: z.object({ workspaceId: idString }).strict(),
  workspaceList: z.object({ ...paged }).strict(),
  workspaceUpdate: z
    .object({
      workspaceId: idString,
      expectedVersion: version,
      name: trimmed(3, 120).optional(),
      description: z.string().max(2000).optional(),
      timezone: z.string().max(100).optional(),
    })
    .strict(),
  memberSet: z
    .object({
      workspaceId: idString,
      expectedVersion: version,
      accountId: z
        .string()
        .min(3)
        .max(128)
        .regex(/^[A-Za-z0-9:_-]+$/),
      role: role.nullable(),
    })
    .strict(),
  sourceSearch: z
    .object({
      workspaceId: idString,
      provider: z.enum(["jira", "confluence"]),
      query: z.string().max(100).optional().default(""),
      cursor,
      startAt: z.number().int().min(0).max(10000).optional().default(0),
    })
    .strict(),
  sourceConnect: z
    .object({
      workspaceId: idString,
      provider: z.enum(["jira", "confluence"]),
      containerKey: z
        .string()
        .trim()
        .min(1)
        .max(255)
        .regex(/^[A-Za-z0-9~_-]+$/),
    })
    .strict(),
  sourceDisconnect: z
    .object({
      workspaceId: idString,
      sourceId: idString,
      rationale: trimmed(8, 1000),
    })
    .strict(),
  sourceSync: z
    .object({
      workspaceId: idString,
      sourceId: idString,
      idempotencyKey: idString,
    })
    .strict(),
  sourceList: z.object({ workspaceId: idString }).strict(),
  assumptionCreate: z
    .object({
      workspaceId: idString,
      title: trimmed(8, 160),
      statement: trimmed(12, 4000),
      rationale: z.string().trim().max(4000).optional().default(""),
      department: z.enum(DEPARTMENTS),
      ownerRef: z.string().trim().max(128).optional().default(""),
      expectedValidUntil: isoDate.nullish(),
      reviewDueAt: isoDate.nullish(),
      accept: z.boolean().optional().default(false),
    })
    .strict(),
  assumptionList: z
    .object({
      workspaceId: idString,
      lifecycle: z
        .enum([
          "candidate",
          "active",
          "challenged",
          "invalidated",
          "reinstated",
          "retired",
        ])
        .optional(),
      department: z.enum(DEPARTMENTS).optional(),
      search: z.string().trim().max(100).optional(),
      ...paged,
    })
    .strict(),
  assumptionGet: z
    .object({ workspaceId: idString, assumptionId: idString })
    .strict(),
  assumptionUpdate: z
    .object({
      workspaceId: idString,
      assumptionId: idString,
      expectedVersion: version,
      title: trimmed(8, 160).optional(),
      statement: trimmed(12, 4000).optional(),
      rationale: z.string().trim().max(4000).optional(),
      department: z.enum(DEPARTMENTS).optional(),
      ownerRef: z.string().trim().max(128).optional(),
      expectedValidUntil: isoDate.nullish(),
      reviewDueAt: isoDate.nullish(),
    })
    .strict(),
  assumptionTransition: z
    .object({
      workspaceId: idString,
      assumptionId: idString,
      expectedVersion: version,
      to: z.enum([
        "active",
        "challenged",
        "invalidated",
        "reinstated",
        "retired",
      ]),
      rationale: trimmed(8, 1000),
    })
    .strict(),
  evidenceCreate: z
    .object({
      workspaceId: idString,
      assumptionId: idString,
      title: trimmed(4, 160),
      excerpt: trimmed(8, 1200),
      polarity: z.enum(["supports", "contradicts", "contextual", "unknown"]),
      observedAt: isoDate.optional(),
      sourceUrl: httpUrl.optional(),
      provider: z
        .enum(["jira", "confluence", "manual"])
        .optional()
        .default("manual"),
      objectId: z.string().trim().max(120).optional(),
    })
    .strict(),
  evidenceList: z
    .object({
      workspaceId: idString,
      assumptionId: idString.optional(),
      reviewState: z
        .enum(["unreviewed", "verified", "rejected", "superseded"])
        .optional(),
      freshness: z
        .enum(["current", "stale", "source_deleted", "access_lost", "unknown"])
        .optional(),
      ...paged,
    })
    .strict(),
  evidenceReview: z
    .object({
      workspaceId: idString,
      evidenceId: idString,
      expectedVersion: version,
      reviewState: z.enum(["verified", "rejected", "superseded"]),
      rationale: trimmed(8, 1000),
    })
    .strict(),
  evidenceDiff: z
    .object({ workspaceId: idString, evidenceId: idString })
    .strict(),
  evidenceRecheck: z
    .object({ workspaceId: idString, evidenceId: idString })
    .strict(),
  nodeCreate: z
    .object({
      workspaceId: idString,
      nodeType: z.enum([
        "decision",
        "commitment",
        "milestone",
        "workstream_team",
      ]),
      title: trimmed(3, 160),
      description: z.string().max(2000).optional().default(""),
      ownerRef: z.string().max(128).nullish(),
      dueDate: isoDate.nullish(),
    })
    .strict(),
  nodeList: z
    .object({ workspaceId: idString, nodeType: nodeType.optional(), ...paged })
    .strict(),
  relationshipPropose: z
    .object({
      workspaceId: idString,
      fromNodeType: nodeType,
      fromNodeId: idString,
      toNodeType: nodeType,
      toNodeId: idString,
      relationshipType: z
        .string()
        .refine((v) => v in RELATIONSHIP_POLICIES, "Unknown relationship type"),
      rationale: trimmed(8, 1000),
      provenanceEvidenceIds: z.array(idString).max(50).optional().default([]),
    })
    .strict(),
  relationshipReview: z
    .object({
      workspaceId: idString,
      relationshipId: idString,
      expectedVersion: version,
      decision: z.enum(["verified", "inferred", "rejected"]),
      rationale: trimmed(8, 1000),
    })
    .strict(),
  relationshipRetract: z
    .object({
      workspaceId: idString,
      relationshipId: idString,
      expectedVersion: version,
      rationale: trimmed(8, 1000),
    })
    .strict(),
  relationshipList: z
    .object({
      workspaceId: idString,
      status: z.enum(["active", "retracted"]).optional(),
      reviewState: z.enum(["proposed", "reviewed", "rejected"]).optional(),
      ...paged,
    })
    .strict(),
  graphExplore: z
    .object({
      workspaceId: idString,
      sourceId: idString,
      sourceType: nodeType,
      maxDepth: z.number().int().min(1).max(6).optional(),
      maxNodes: z.number().int().min(1).max(2000).optional(),
      includeInferred: z.boolean().optional(),
    })
    .strict(),
  nodeLookup: z
    .object({ workspaceId: idString, ids: z.array(idString).min(1).max(200) })
    .strict(),
  discoveryStart: z
    .object({
      workspaceId: idString,
      sourceIds: z.array(idString).max(20).optional(),
      idempotencyKey: idString,
    })
    .strict(),
  candidateDecision: z
    .object({
      workspaceId: idString,
      assumptionId: idString,
      expectedVersion: version,
      decision: z.enum(["accept", "dismiss"]),
      rationale: trimmed(8, 1000),
    })
    .strict(),
  investigationStart: z
    .object({
      workspaceId: idString,
      assumptionId: idString,
      triggerType: z
        .enum(["evidence_verified", "source_changed", "manual"])
        .optional()
        .default("manual"),
      triggerRef: z.string().max(120).optional().default("manual"),
      idempotencyKey: idString,
    })
    .strict(),
  investigationList: z
    .object({
      workspaceId: idString,
      status: z.string().max(40).optional(),
      ...paged,
    })
    .strict(),
  investigationGet: z
    .object({ workspaceId: idString, investigationId: idString })
    .strict(),
  pathReview: z
    .object({
      workspaceId: idString,
      investigationId: idString,
      expectedVersion: version,
      pathId: z.string().min(1).max(60),
      decision: z.enum(["confirmed", "dismissed"]),
      rationale: trimmed(8, 1000),
    })
    .strict(),
  investigationClose: z
    .object({
      workspaceId: idString,
      investigationId: idString,
      expectedVersion: version,
      decision: z.enum(["resolved", "dismissed"]),
      rationale: trimmed(8, 1000),
    })
    .strict(),
  interventionPropose: z
    .object({
      workspaceId: idString,
      investigationId: idString,
      projectKey: z.string().regex(/^[A-Z][A-Z0-9_]{1,19}$/),
      issueType: z.string().trim().min(1).max(60).default("Task"),
      summary: trimmed(8, 255),
      description: trimmed(8, 4000),
    })
    .strict(),
  interventionList: z
    .object({
      workspaceId: idString,
      status: z.string().max(40).optional(),
      ...paged,
    })
    .strict(),
  interventionDecision: z
    .object({
      workspaceId: idString,
      interventionId: idString,
      expectedVersion: version,
      decision: z.enum(["approve", "reject", "cancel"]),
      rationale: trimmed(8, 1000),
    })
    .strict(),
  interventionExecute: z
    .object({
      workspaceId: idString,
      interventionId: idString,
      expectedVersion: version,
    })
    .strict(),
  auditList: z
    .object({
      workspaceId: idString,
      entityType: z.string().max(40).optional(),
      ...paged,
    })
    .strict(),
  dashboard: z.object({ workspaceId: idString }).strict(),
  demoInstall: z.object({}).strict(),
  demoReset: z
    .object({ confirmNamespace: z.string().min(1).max(100) })
    .strict(),
  export: z.object({ workspaceId: idString }).strict(),
  workspaceDelete: z
    .object({ workspaceId: idString, confirmName: z.string().min(1).max(120) })
    .strict(),
} as const;

export function parse<S extends ZodTypeAny>(
  schema: S,
  payload: unknown,
): z.infer<S> {
  const result = schema.safeParse(payload ?? {});
  if (!result.success) {
    const issue = result.error.issues[0];
    const where = issue?.path.length ? `${issue.path.join(".")}: ` : "";
    throw new AppError(
      "VALIDATION_ERROR",
      `${where}${issue?.message ?? "Invalid request."}`.slice(0, 200),
    );
  }
  return result.data;
}

