import scenario from "../../examples/demo-scenario.json";
import { AppError } from "../domain/errors";
import { requirePermission } from "../domain/authz";
import { transition } from "../domain/lifecycle";
import {
  SCHEMA_VERSION,
  type Assumption,
  type Evidence,
  type Freshness,
  type GraphNodeRecord,
  type Intervention,
  type Investigation,
  type JiraIssuePayload,
  type NodeType,
  type Relationship,
  type ReviewState,
  type Workspace,
  type WorkItem,
} from "../domain/types";
import { audit } from "./audit";
import { iso, type Ctx } from "./context";
import { recomputeAssumption } from "./evidenceService";
import { buildPreview } from "./interventionService";
import { payloadHash } from "../domain/text";
import { createInvestigation } from "./investigationService";
import { K } from "./keys";
import { deletePrefix } from "./workspaceService";

export const DEMO_WORKSPACE_ID = scenario.workspace.id;
export const DEMO_NAMESPACE = scenario.namespace;
export const DEMO_LABEL = scenario.label;

/** Demo record refs are resolved to node types from the seed itself; nothing is inferred from ID spelling. */
const typeOfRef = (
  ref: string,
  assumptionIds: Set<string>,
  nodeTypes: Map<string, string>,
  workItemIds: Set<string>,
  evidenceIds: Set<string>,
): NodeType | null => {
  if (assumptionIds.has(ref)) return "assumption";
  if (evidenceIds.has(ref)) return "evidence";
  if (workItemIds.has(ref)) return "jira_issue";
  const nodeType = nodeTypes.get(ref);
  return (nodeType as NodeType | undefined) ?? null;
};

/**
 * Installs the isolated synthetic demo namespace. Records come from examples/demo-scenario.json; every derived
 * value (challenge state, review-required flags, assessments, investigations, impact paths) is COMPUTED by the same
 * domain code that serves live data. Seed states such as unreviewed/rejected/superseded/stale evidence and
 * proposed/retracted/rejected relationships are deliberate: they must not change lifecycle or traversal outcomes.
 */
export async function installDemo(
  ctx: Ctx,
  payload: unknown,
): Promise<{
  workspace: Workspace;
  investigationId: string;
  namespace: string;
  label: string;
}> {
  void payload;
  if (!ctx.accountId)
    throw new AppError(
      "UNAUTHENTICATED",
      "Sign in to Atlassian to use ASMPT0.",
    );
  const existing = await ctx.repo.get<Workspace>(
    K.workspace(DEMO_WORKSPACE_ID),
  );
  if (existing) {
    requirePermission(existing, ctx.accountId, "admin");
    if (!existing.synthetic)
      throw new AppError(
        "FORBIDDEN",
        "The demo workspace ID is occupied by a non-demo workspace.",
      );
    await purgeDemo(ctx, existing);
  }
  const now = iso(ctx);
  const workspace: Workspace = {
    id: DEMO_WORKSPACE_ID,
    installationId: ctx.installationId,
    name: `${DEMO_LABEL}: ${scenario.workspace.name}`,
    description:
      "Synthetic demonstration namespace. Isolated from live customer data and safe to reset.",
    ownerRef: ctx.accountId,
    timezone: "UTC",
    status: "active",
    synthetic: true,
    namespace: DEMO_NAMESPACE,
    members: [
      {
        accountId: ctx.accountId,
        role: "admin",
        addedBy: ctx.accountId,
        addedAt: now,
      },
    ],
    settings: { retentionDays: 30 },
    createdAt: now,
    updatedAt: now,
    createdBy: ctx.accountId,
    version: 1,
    schemaVersion: SCHEMA_VERSION,
  };
  const w = workspace.id;
  await ctx.repo.put(K.workspace(w), workspace);
  await ctx.repo.put(K.membership(ctx.accountId, w), { workspaceId: w });
  await audit(ctx, {
    workspaceId: w,
    system: true,
    action: "workspace.created",
    entityType: "workspace",
    entityId: w,
    afterVersion: 1,
    safeMetadata: { synthetic: true },
  });

  const seedAudit = (
    action: string,
    entityType: string,
    entityId: string,
    rationale: string | null = null,
  ): Promise<unknown> =>
    audit(ctx, {
      workspaceId: w,
      system: true,
      action,
      entityType,
      entityId,
      rationale,
      safeMetadata: { synthetic: true },
    });

  const assumptions = scenario.assumptions as Array<{
    id: string;
    title: string;
    statement: string;
    department: string;
    rationale: string;
    final: "active" | "candidate" | "retired";
    origin: "synthetic" | "discovery";
  }>;
  const evidenceSeed = scenario.evidence as Array<{
    id: string;
    assumptionId: string;
    title: string;
    excerpt: string;
    polarity: Evidence["polarity"];
    reviewState: ReviewState;
    freshness: Freshness;
    suspectedInjection?: boolean;
  }>;
  const nodes = scenario.nodes as Array<{
    id: string;
    type: "decision" | "commitment" | "milestone" | "workstream_team";
    title: string;
  }>;
  const workItems = scenario.workItems as Array<{ id: string; title: string }>;
  const relationships = scenario.relationships as Array<{
    id: string;
    from: string;
    to: string;
    type: string;
    class: Relationship["verificationClass"];
    review: Relationship["reviewState"];
    status: Relationship["status"];
  }>;
  const interventionSeed = scenario.intervention as {
    id: string;
    projectKey: string;
    summary: string;
    description: string;
  };

  const assumptionIds = new Set(assumptions.map((a) => a.id));
  const evidenceIds = new Set(evidenceSeed.map((e) => e.id));
  const workItemIds = new Set(workItems.map((i) => i.id));
  const nodeTypes = new Map(nodes.map((n) => [n.id, n.type]));

  // 1. Assumptions: created as candidates; acceptance and retirement are recorded human-style decisions.
  const assumptionRecords = new Map<string, Assumption>();
  for (const seed of assumptions) {
    const base: Assumption = {
      id: seed.id,
      workspaceId: w,
      title: seed.title,
      statement: seed.statement,
      rationale: seed.rationale,
      department: seed.department,
      ownerRef: "synthetic-pmo-owner",
      lifecycleState: "candidate",
      expectedValidUntil: null,
      reviewDueAt: null,
      reviewRequired: seed.final === "candidate",
      reviewReason:
        seed.final === "candidate"
          ? "Discovered candidate awaiting review."
          : null,
      sourceRefs:
        seed.origin === "discovery"
          ? [
              {
                provider: "confluence",
                cloudId: null,
                containerId: null,
                objectId: `${DEMO_NAMESPACE}:platform-weekly`,
                objectType: "page",
                canonicalUrl: "",
                version: "synthetic-v1",
                lastModifiedAt: now,
                excerptLocator: "chars:0-120",
              },
            ]
          : [],
      fingerprint: null,
      origin: seed.origin,
      createdBy: "synthetic",
      lifecycleHistory: [],
      createdAt: iso(ctx),
      updatedAt: iso(ctx),
      version: 1,
      schemaVersion: SCHEMA_VERSION,
    };
    const record =
      seed.final === "candidate"
        ? base
        : transition(
            base,
            seed.final,
            "synthetic-reviewer",
            seed.final === "active"
              ? "Demo baseline acceptance by the programme board."
              : seed.rationale,
            { automated: false, now: iso(ctx) },
          );
    assumptionRecords.set(seed.id, record);
    await ctx.repo.put(K.assumption(w, record.id), record);
    await seedAudit("assumption.created", "assumption", record.id, null);
  }

  // 2. Evidence with deliberately varied review and freshness states. None of these states may move a lifecycle by themselves.
  for (const seed of evidenceSeed) {
    const t = iso(ctx);
    const reviewed = seed.reviewState !== "unreviewed";
    const record: Evidence = {
      id: seed.id,
      workspaceId: w,
      assumptionId: seed.assumptionId,
      title: seed.title,
      excerpt: seed.excerpt,
      polarity: seed.polarity,
      reviewState: seed.reviewState,
      sourceRef: {
        provider: "synthetic",
        cloudId: null,
        containerId: null,
        objectId: `${DEMO_NAMESPACE}:${seed.id}`,
        objectType: "synthetic_document",
        canonicalUrl: "",
        version: "synthetic-v1",
        lastModifiedAt: t,
        excerptLocator: null,
      },
      sourceVersion: "synthetic-v1",
      sourceUpdatedAt: t,
      observedAt: t,
      capturedAt: t,
      capturedBy: "synthetic",
      extractionMethod: "synthetic",
      freshnessState: seed.freshness,
      reviewerRef: reviewed ? "synthetic-reviewer" : null,
      reviewedAt: reviewed ? t : null,
      reviewRationale: reviewed
        ? seed.reviewState === "rejected"
          ? "Hearsay with no source; rejected by the reviewer."
          : seed.reviewState === "superseded"
            ? "Superseded by a later capture of the same source."
            : "Checked against the synthetic source document."
        : null,
      supersedesEvidenceId: null,
      suspectedInjection: seed.suspectedInjection === true,
      contentHash: null,
      changeDetectedAt: seed.freshness === "stale" ? t : null,
      createdAt: t,
      updatedAt: t,
      version: 1,
      schemaVersion: SCHEMA_VERSION,
    };
    await ctx.repo.put(K.evidence(w, record.id), record);
    await ctx.repo.put(K.evidenceLink(w, record.assumptionId, record.id), {
      evidenceId: record.id,
    });
    if (record.suspectedInjection) {
      const owner = assumptionRecords.get(record.assumptionId);
      if (owner && owner.lifecycleState === "candidate") {
        const flagged: Assumption = {
          ...owner,
          reviewReason:
            "Source text contains instruction-like content. Treated as data; inspect before accepting.",
        };
        assumptionRecords.set(owner.id, flagged);
        await ctx.repo.put(K.assumption(w, owner.id), flagged);
      }
    }
    await seedAudit(
      `evidence.${record.reviewState === "unreviewed" ? "created" : record.reviewState}`,
      "evidence",
      record.id,
      record.reviewRationale,
    );
  }

  // 3. Organisational nodes, synthetic Jira work items, and relationships in every review/status combination.
  for (const n of nodes) {
    const record: GraphNodeRecord = {
      id: n.id,
      workspaceId: w,
      nodeType: n.type,
      title: n.title,
      description: "Synthetic scenario node.",
      ownerRef: null,
      dueDate: null,
      status: "open",
      sourceRefs: [],
      createdBy: "synthetic",
      createdAt: iso(ctx),
      updatedAt: iso(ctx),
      version: 1,
      schemaVersion: SCHEMA_VERSION,
    };
    await ctx.repo.put(K.node(w, record.id), record);
    await seedAudit(`${n.type}.created`, n.type, record.id, null);
  }
  for (const item of workItems) {
    const record: WorkItem = {
      id: item.id,
      workspaceId: w,
      provider: "synthetic",
      providerObjectId: item.id,
      issueKey: null,
      title: item.title,
      status: "Synthetic",
      projectRef: null,
      dueDate: null,
      sourceUpdatedAt: iso(ctx),
      canonicalUrl: "",
      externalId: null,
      syncState: "current",
      contentHash: null,
      bodyExcerpt: "",
      nodeType: "jira_issue",
      createdAt: iso(ctx),
      updatedAt: iso(ctx),
      version: 1,
      schemaVersion: SCHEMA_VERSION,
    };
    await ctx.repo.put(K.workItem(w, "synthetic", item.id), record);
    await seedAudit("workitem.seeded", "jira_issue", record.id, null);
  }
  for (const seed of relationships) {
    const fromType = typeOfRef(
      seed.from,
      assumptionIds,
      nodeTypes,
      workItemIds,
      evidenceIds,
    );
    const toType = typeOfRef(
      seed.to,
      assumptionIds,
      nodeTypes,
      workItemIds,
      evidenceIds,
    );
    if (!fromType || !toType)
      throw new AppError(
        "VALIDATION_ERROR",
        `Demo relationship ${seed.id} has an unresolvable endpoint.`,
      );
    const reviewed = seed.review !== "proposed";
    const record: Relationship = {
      id: seed.id,
      workspaceId: w,
      fromNodeType: fromType,
      fromNodeId: seed.from,
      toNodeType: toType,
      toNodeId: seed.to,
      relationshipType: seed.type,
      verificationClass: seed.class,
      reviewState: seed.review,
      status: seed.status,
      rationale: "Synthetic scenario relationship.",
      provenanceEvidenceIds: [],
      sourceRefs: [],
      createdBy: "synthetic",
      reviewedBy: reviewed ? "synthetic-reviewer" : null,
      reviewedAt: reviewed ? iso(ctx) : null,
      reviewRationale: reviewed
        ? seed.review === "rejected"
          ? "Duplicate of another recorded link; rejected."
          : "Reviewed as part of the synthetic scenario."
        : null,
      suggestedVia: null,
      synthetic: true,
      createdAt: iso(ctx),
      updatedAt: iso(ctx),
      version: 1,
      schemaVersion: SCHEMA_VERSION,
    };
    await ctx.repo.put(K.relationship(w, record.id), record);
    await seedAudit(
      `relationship.${seed.review === "proposed" ? "proposed" : seed.review === "rejected" ? "rejected" : "reviewed"}`,
      "relationship",
      record.id,
      record.reviewRationale,
    );
  }

  // 4. Derived state: assessments, the single automated transition, and review-required flags.
  for (const seed of assumptions) await recomputeAssumption(ctx, w, seed.id);

  // 5. Investigations for every assumption whose computed state warrants review.
  const investigations = new Map<string, Investigation>();
  for (const seed of assumptions) {
    const record = await ctx.repo.get<Assumption>(K.assumption(w, seed.id));
    if (
      !record ||
      record.lifecycleState === "candidate" ||
      record.lifecycleState === "retired"
    )
      continue;
    const wantsChallenge = record.lifecycleState === "challenged";
    const wantsReview = record.reviewRequired;
    if (!wantsChallenge && !wantsReview) continue;
    const { investigation } = await createInvestigation(ctx, w, {
      assumptionId: record.id,
      triggerType: wantsChallenge ? "evidence_verified" : "source_changed",
      triggerRef: wantsChallenge ? "demo-e-change" : "demo-e-oldplan",
      idempotencyKey: `demo-inv-${record.id}-${ctx.now().getTime()}`,
    });
    investigations.set(record.id, investigation);
  }
  const flagship = investigations.get("demo-a-supplier-date");
  if (!flagship)
    throw new AppError(
      "INTERNAL_ERROR",
      "The synthetic demo failed to compute its flagship investigation.",
    );

  // 6. One awaiting-approval intervention, labelled synthetic. Nothing is created in Jira by seeding it.
  const issuePayload: JiraIssuePayload = {
    projectKey: interventionSeed.projectKey,
    issueType: "Task",
    summary: `[SYNTHETIC DEMO] ${interventionSeed.summary}`,
    description: `${interventionSeed.description}\n\nRaised from ASMPT0 investigation ${flagship.id}. Approved by a person before creation.`,
  };
  const intervention: Intervention = {
    id: interventionSeed.id,
    workspaceId: w,
    investigationId: flagship.id,
    actionType: "create_jira_issue",
    targetProvider: "jira",
    targetRef: interventionSeed.projectKey,
    proposedPayload: issuePayload,
    payloadHash: payloadHash(issuePayload),
    previewText: buildPreview(issuePayload),
    status: "awaiting_approval",
    idempotencyKey: `demo-int-${interventionSeed.id}-${ctx.now().getTime()}`,
    requestedBy: "synthetic",
    approvedBy: null,
    approvedAt: null,
    decisionRationale: null,
    executedBy: null,
    executedAt: null,
    resultRef: null,
    resultUrl: null,
    errorCode: null,
    attempts: 0,
    createdAt: iso(ctx),
    updatedAt: iso(ctx),
    version: 1,
    schemaVersion: SCHEMA_VERSION,
  };
  await ctx.repo.put(K.intervention(w, intervention.id), intervention);
  await seedAudit(
    "intervention.proposed",
    "intervention",
    intervention.id,
    null,
  );

  await audit(ctx, {
    workspaceId: w,
    system: true,
    action: "demo.installed",
    entityType: "workspace",
    entityId: w,
    afterVersion: 1,
    safeMetadata: {
      namespace: DEMO_NAMESPACE,
      synthetic: true,
      assumptions: assumptions.length,
      evidence: evidenceSeed.length,
      relationships: relationships.length,
      investigations: investigations.size,
    },
  });
  return {
    workspace,
    investigationId: flagship.id,
    namespace: DEMO_NAMESPACE,
    label: DEMO_LABEL,
  };
}

async function purgeDemo(ctx: Ctx, workspace: Workspace): Promise<number> {
  // Safety: only a workspace flagged synthetic and in the demo namespace can be purged here.
  if (
    !workspace.synthetic ||
    workspace.namespace !== DEMO_NAMESPACE ||
    workspace.id !== DEMO_WORKSPACE_ID
  )
    throw new AppError(
      "FORBIDDEN",
      "Only the synthetic demo namespace can be reset.",
    );
  const removed = await deletePrefix(ctx, K.ws(workspace.id));
  await ctx.repo.delete(K.workspace(workspace.id));
  for (const m of workspace.members)
    await ctx.repo.delete(K.membership(m.accountId, workspace.id));
  return removed;
}

export async function resetDemo(
  ctx: Ctx,
  payload: unknown,
): Promise<{ reset: boolean; removed: number; namespace: string }> {
  const input = payload as { confirmNamespace?: string };
  if (input?.confirmNamespace !== DEMO_NAMESPACE)
    throw new AppError(
      "VALIDATION_ERROR",
      "Type the exact demo namespace to confirm the reset.",
    );
  const existing = await ctx.repo.get<Workspace>(
    K.workspace(DEMO_WORKSPACE_ID),
  );
  if (!existing) return { reset: false, removed: 0, namespace: DEMO_NAMESPACE };
  requirePermission(existing, ctx.accountId, "admin");
  const removed = await purgeDemo(ctx, existing);
  await audit(ctx, {
    workspaceId: null,
    system: true,
    action: "demo.reset",
    entityType: "workspace",
    entityId: DEMO_WORKSPACE_ID,
    safeMetadata: {
      namespace: DEMO_NAMESPACE,
      recordsRemoved: removed,
      liveDataTouched: false,
    },
  });
  return { reset: true, removed, namespace: DEMO_NAMESPACE };
}


