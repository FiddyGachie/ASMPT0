import { AppError } from './errors';
import type { Permission, Role, Workspace } from './types';

const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  viewer: new Set<Permission>(['read']),
  contributor: new Set<Permission>(['read', 'contribute']),
  reviewer: new Set<Permission>(['read', 'contribute', 'review']),
  approver: new Set<Permission>(['read', 'contribute', 'review', 'approve']),
  admin: new Set<Permission>(['read', 'contribute', 'review', 'approve', 'admin'])
};

export const ROLES: readonly Role[] = ['viewer', 'contributor', 'reviewer', 'approver', 'admin'];

export function roleOf(workspace: Workspace, accountId: string): Role | null {
  return workspace.members.find(member => member.accountId === accountId)?.role ?? null;
}

export function can(role: Role | null, permission: Permission): boolean {
  return role !== null && ROLE_PERMISSIONS[role].has(permission);
}

/**
 * Server-side check. The account ID comes from the Forge context and the workspace is
 * loaded from storage; neither value is trusted from the browser payload.
 * A non-member receives NOT_FOUND so workspace existence is not disclosed.
 */
export function requirePermission(workspace: Workspace | undefined, accountId: string, permission: Permission): Workspace {
  if (!workspace) throw new AppError('NOT_FOUND', 'Workspace not found.');
  const role = roleOf(workspace, accountId);
  if (role === null) throw new AppError('NOT_FOUND', 'Workspace not found.');
  if (!can(role, permission)) throw new AppError('FORBIDDEN', 'Your workspace role does not allow this action.');
  return workspace;
}

