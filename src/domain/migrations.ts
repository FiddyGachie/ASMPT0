import { AppError } from './errors';
import { SCHEMA_VERSION } from './types';

/**
 * Versioned-record strategy.
 * - Every persisted record carries `schemaVersion` (currently 1).
 * - A reader never interprets a record NEWER than the code understands (rolled-back deploys must not corrupt data).
 * - Older records are upgraded lazily on read by registered steps, then re-persisted on the next write.
 * - Adding schema version N+1 means: bump SCHEMA_VERSION, register a step from N here, add a fixture test.
 */
export type MigrationStep = (record: Record<string, unknown>) => Record<string, unknown>;

export const MIGRATIONS: Record<number, MigrationStep> = {
  // Example shape for the future: 1: record => ({ ...record, newField: null, schemaVersion: 2 })
};

export function migrateRecord<T>(raw: unknown, target: number = SCHEMA_VERSION, steps: Record<number, MigrationStep> = MIGRATIONS): T {
  if (!raw || typeof raw !== 'object') throw new AppError('INTERNAL_ERROR', 'Stored record is not an object.');
  let record = raw as Record<string, unknown>;
  let version = typeof record.schemaVersion === 'number' ? record.schemaVersion : 0;
  if (version > target) throw new AppError('INTERNAL_ERROR', 'Stored record was written by a newer version of ASMPT0.');
  while (version < target) {
    const step = steps[version];
    if (!step) throw new AppError('INTERNAL_ERROR', `No migration registered from schema version ${version}.`);
    record = step(record);
    if (record.schemaVersion !== version + 1) throw new AppError('INTERNAL_ERROR', 'Migration step did not advance schemaVersion.');
    version += 1;
  }
  return record as T;
}

