import { AppError } from '../domain/errors';
import { payloadHash, sha256 } from '../domain/text';
import type { Ctx } from './context';
import { K } from './keys';

interface IdempotencyRecord<T> {
  payloadHash: string;
  createdAt: string;
  result: T | null;
}

/**
 * Binds a key to installation, actor, action and normalized payload hash.
 * - First call claims the key atomically and returns { fresh: true }.
 * - Same key and same payload returns the stored result (or null while still in flight).
 * - Same key with a different payload is a conflict.
 */
export async function claim<T>(ctx: Ctx, action: string, key: string, payload: unknown): Promise<{ fresh: true; storeKey: string } | { fresh: false; result: T | null }> {
  const storeKey = K.idempotency(sha256(`${ctx.installationId}|${ctx.accountId}|${action}|${key}`));
  const hash = payloadHash(payload);
  const record: IdempotencyRecord<T> = { payloadHash: hash, createdAt: ctx.now().toISOString(), result: null };
  if (await ctx.repo.create(storeKey, record)) return { fresh: true, storeKey };
  const existing = await ctx.repo.get<IdempotencyRecord<T>>(storeKey);
  if (!existing) throw new AppError('CONFLICT_VERSION', 'Idempotency state changed. Retry.');
  if (existing.payloadHash !== hash) throw new AppError('DUPLICATE_REQUEST', 'This idempotency key was already used with a different payload.');
  return { fresh: false, result: existing.result };
}

export async function complete<T>(ctx: Ctx, storeKey: string, payload: unknown, result: T): Promise<void> {
  await ctx.repo.put<IdempotencyRecord<T>>(storeKey, { payloadHash: payloadHash(payload), createdAt: ctx.now().toISOString(), result });
}

/** Release a claim after a permanent pre-execution failure so the user can correct and retry. */
export async function release(ctx: Ctx, storeKey: string): Promise<void> {
  await ctx.repo.delete(storeKey);
}

