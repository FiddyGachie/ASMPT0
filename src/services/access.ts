import { AppError } from '../domain/errors';
import { requirePermission } from '../domain/authz';
import { migrateRecord } from '../domain/migrations';
import type { Permission, Workspace } from '../domain/types';
import type { Ctx } from './context';
import { K } from './keys';

/**
 * Every workspace-scoped operation starts here. The workspace is loaded from storage and the
 * actor comes from the Forge context; the browser only supplies a workspace ID to look up.
 */
export async function authorize(ctx: Ctx, workspaceId: string, permission: Permission): Promise<Workspace> {
  if (!ctx.accountId) throw new AppError('UNAUTHENTICATED', 'Sign in to Atlassian to use ASMPT0.');
  if (typeof workspaceId !== 'string' || workspaceId.length === 0 || workspaceId.length > 100) throw new AppError('VALIDATION_ERROR', 'A workspace ID is required.');
  const stored = await ctx.repo.get<Workspace>(K.workspace(workspaceId));
  return requirePermission(stored ? migrateRecord<Workspace>(stored) : undefined, ctx.accountId, permission);
}

/** Records fetched by ID must belong to the authorised workspace. Prevents cross-workspace IDOR. */
export function assertOwned<T extends { workspaceId: string }>(record: T | undefined, workspaceId: string, label: string): T {
  if (!record || record.workspaceId !== workspaceId) throw new AppError('NOT_FOUND', `${label} not found.`);
  return migrateRecord<T>(record);
}


