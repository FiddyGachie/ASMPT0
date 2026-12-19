import { SCHEMA_VERSION, type AuditEvent } from '../domain/types';
import { iso, type Ctx } from './context';
import { invertedStamp, K } from './keys';

export interface AuditInput {
  workspaceId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  beforeVersion?: number | null;
  afterVersion?: number | null;
  rationale?: string | null;
  system?: boolean;
  safeMetadata?: Record<string, string | number | boolean | null>;
}

/** Append-only. Metadata must be safe (no source content, tokens or personal data). */
export async function audit(ctx: Ctx, input: AuditInput): Promise<AuditEvent> {
  const id = ctx.newId('aud');
  const event: AuditEvent = {
    id,
    installationId: ctx.installationId,
    workspaceId: input.workspaceId,
    actorType: input.system ? 'system' : 'account',
    actorRef: input.system ? 'system' : ctx.accountId,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    beforeVersion: input.beforeVersion ?? null,
    afterVersion: input.afterVersion ?? null,
    rationale: input.rationale ?? null,
    correlationId: ctx.correlationId,
    occurredAt: iso(ctx),
    safeMetadata: input.safeMetadata ?? {},
    schemaVersion: SCHEMA_VERSION
  };
  const stamp = invertedStamp(ctx.now());
  const key = input.workspaceId ? K.audit(input.workspaceId, stamp, id) : K.globalAudit(stamp, id);
  await ctx.repo.put(key, event);
  return event;
}

