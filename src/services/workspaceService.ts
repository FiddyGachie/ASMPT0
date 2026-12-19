import { AppError } from "../domain/errors";
import {
  SCHEMA_VERSION,
  type Member,
  type Page,
  type Workspace,
} from "../domain/types";
import { clampLimit, updateVersioned } from "../ports/repository";
import { assertOwned, authorize } from "./access";
import { audit } from "./audit";
import { iso, type Ctx } from "./context";
import { K } from "./keys";
import { parse, schemas } from "./validation";

export const MAX_MEMBERS = 200;

export async function createWorkspace(
  ctx: Ctx,
  payload: unknown,
): Promise<Workspace> {
  if (!ctx.accountId)
    throw new AppError(
      "UNAUTHENTICATED",
      "Sign in to Atlassian to use ASMPT0.",
    );
  const input = parse(schemas.workspaceCreate, payload);
  const now = iso(ctx);
  const id = ctx.newId("ws");
  const workspace: Workspace = {
    id,
    installationId: ctx.installationId,
    name: input.name,
    description: input.description.trim(),
    ownerRef: ctx.accountId,
    timezone: input.timezone,
    status: "active",
    synthetic: false,
    namespace: null,
    members: [
      {
        accountId: ctx.accountId,
        role: "admin",
        addedBy: ctx.accountId,
        addedAt: now,
      },
    ],
    settings: { retentionDays: 365 },
    createdAt: now,
    updatedAt: now,
    createdBy: ctx.accountId,
    version: 1,
    schemaVersion: SCHEMA_VERSION,
  };
  await ctx.repo.put(K.workspace(id), workspace);
  await ctx.repo.put(K.membership(ctx.accountId, id), { workspaceId: id });
  await audit(ctx, {
    workspaceId: id,
    action: "workspace.created",
    entityType: "workspace",
    entityId: id,
    afterVersion: 1,
  });
  return workspace;
}

export async function listWorkspaces(
  ctx: Ctx,
  payload: unknown,
): Promise<Page<Workspace>> {
  if (!ctx.accountId)
    throw new AppError(
      "UNAUTHENTICATED",
      "Sign in to Atlassian to use ASMPT0.",
    );
  const input = parse(schemas.workspaceList, payload ?? {});
  const page = await ctx.repo.list<{ workspaceId: string }>(
    K.membershipPrefix(ctx.accountId),
    { cursor: input.cursor ?? null, limit: clampLimit(input.limit) },
  );
  const items: Workspace[] = [];
  for (const entry of page.entries) {
    const workspace = await ctx.repo.get<Workspace>(
      K.workspace(entry.value.workspaceId),
    );
    // Membership is re-verified against the workspace record; the index alone grants nothing.
    if (
      workspace &&
      workspace.members.some((m) => m.accountId === ctx.accountId)
    )
      items.push(workspace);
  }
  return { items, nextCursor: page.nextCursor };
}

export async function getWorkspace(
  ctx: Ctx,
  payload: unknown,
): Promise<Workspace & { myRole: Member["role"] }> {
  const { workspaceId } = parse(schemas.workspaceId, payload);
  const workspace = await authorize(ctx, workspaceId, "read");
  const me = workspace.members.find((m) => m.accountId === ctx.accountId);
  return { ...workspace, myRole: me?.role ?? "viewer" };
}

export async function updateWorkspace(
  ctx: Ctx,
  payload: unknown,
): Promise<Workspace> {
  const input = parse(schemas.workspaceUpdate, payload);
  await authorize(ctx, input.workspaceId, "admin");
  const updated = await updateVersioned<Workspace>(
    ctx.repo,
    K.workspace(input.workspaceId),
    input.expectedVersion,
    (current) => ({
      ...current,
      name: input.name ?? current.name,
      description: input.description ?? current.description,
      timezone: input.timezone ?? current.timezone,
      updatedAt: iso(ctx),
      version: current.version + 1,
    }),
  );
  await audit(ctx, {
    workspaceId: updated.id,
    action: "workspace.updated",
    entityType: "workspace",
    entityId: updated.id,
    beforeVersion: input.expectedVersion,
    afterVersion: updated.version,
  });
  return updated;
}

/** role === null removes the member. The last admin can never be removed or demoted. */
export async function setMember(
  ctx: Ctx,
  payload: unknown,
): Promise<Workspace> {
  const input = parse(schemas.memberSet, payload);
  await authorize(ctx, input.workspaceId, "admin");
  const updated = await updateVersioned<Workspace>(
    ctx.repo,
    K.workspace(input.workspaceId),
    input.expectedVersion,
    (current) => {
      const others = current.members.filter(
        (m) => m.accountId !== input.accountId,
      );
      const next: Member[] =
        input.role === null
          ? others
          : [
              ...others,
              {
                accountId: input.accountId,
                role: input.role,
                addedBy: ctx.accountId,
                addedAt: iso(ctx),
              },
            ];
      if (!next.some((m) => m.role === "admin"))
        throw new AppError(
          "VALIDATION_ERROR",
          "A workspace must keep at least one admin.",
        );
      if (next.length > MAX_MEMBERS)
        throw new AppError(
          "VALIDATION_ERROR",
          `A workspace supports at most ${MAX_MEMBERS} members.`,
        );
      return {
        ...current,
        members: next,
        updatedAt: iso(ctx),
        version: current.version + 1,
      };
    },
  );
  if (input.role === null)
    await ctx.repo.delete(K.membership(input.accountId, input.workspaceId));
  else
    await ctx.repo.put(K.membership(input.accountId, input.workspaceId), {
      workspaceId: input.workspaceId,
    });
  await audit(ctx, {
    workspaceId: updated.id,
    action:
      input.role === null ? "workspace.member_removed" : "workspace.member_set",
    entityType: "workspace",
    entityId: updated.id,
    beforeVersion: input.expectedVersion,
    afterVersion: updated.version,
    safeMetadata: { subject: input.accountId, role: input.role },
  });
  return updated;
}

/** Bounded JSON export of a workspace's records (export requirement). Requires admin. */
export async function exportWorkspace(
  ctx: Ctx,
  payload: unknown,
): Promise<{
  exportedAt: string;
  truncated: boolean;
  records: Record<string, unknown[]>;
}> {
  const { workspaceId } = parse(schemas.workspaceId, payload);
  const workspace = await authorize(ctx, workspaceId, "admin");
  const records: Record<string, unknown[]> = { workspace: [workspace] };
  let truncated = false;
  const groups: [string, string][] = [
    ["assumptions", K.assumptionPrefix(workspaceId)],
    ["evidence", K.evidencePrefix(workspaceId)],
    ["nodes", K.nodePrefix(workspaceId)],
    ["relationships", K.relationshipPrefix(workspaceId)],
    ["investigations", K.investigationPrefix(workspaceId)],
    ["interventions", K.interventionPrefix(workspaceId)],
    ["sources", K.sourcePrefix(workspaceId)],
    ["audit", K.auditPrefix(workspaceId)],
  ];
  for (const [name, prefix] of groups) {
    const page = await ctx.repo.list<unknown>(prefix, { limit: 100 });
    records[name] = page.entries.map((e) => e.value);
    if (page.nextCursor) truncated = true;
  }
  await audit(ctx, {
    workspaceId,
    action: "workspace.exported",
    entityType: "workspace",
    entityId: workspaceId,
    safeMetadata: { truncated },
  });
  return { exportedAt: iso(ctx), truncated, records };
}

/** Deletes every record under the workspace prefix. Audit retention: a tombstone audit event is written globally. */
export async function deleteWorkspace(
  ctx: Ctx,
  payload: unknown,
): Promise<{ deleted: number }> {
  const input = parse(schemas.workspaceDelete, payload);
  const workspace = await authorize(ctx, input.workspaceId, "admin");
  if (workspace.name !== input.confirmName)
    throw new AppError(
      "VALIDATION_ERROR",
      "Type the exact workspace name to confirm deletion.",
    );
  const members = workspace.members;
  const deleted = await deletePrefix(ctx, K.ws(input.workspaceId));
  await ctx.repo.delete(K.workspace(input.workspaceId));
  for (const member of members)
    await ctx.repo.delete(K.membership(member.accountId, input.workspaceId));
  await audit(ctx, {
    workspaceId: null,
    action: "workspace.deleted",
    entityType: "workspace",
    entityId: input.workspaceId,
    safeMetadata: { recordsDeleted: deleted },
  });
  return { deleted };
}

export async function deletePrefix(
  ctx: Ctx,
  prefix: string,
  hardLimit = 5000,
): Promise<number> {
  let count = 0;
  for (;;) {
    const page = await ctx.repo.list<unknown>(prefix, { limit: 100 });
    if (page.entries.length === 0) break;
    for (const entry of page.entries) await ctx.repo.delete(entry.key);
    count += page.entries.length;
    if (count >= hardLimit) break;
  }
  return count;
}

export { assertOwned };

