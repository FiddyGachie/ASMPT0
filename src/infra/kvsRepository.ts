import { kvs, WhereConditions } from "@forge/kvs";
import type {
  Entry,
  ListOptions,
  ListResult,
  Repository,
} from "../ports/repository";

/** Forge Key-Value Store implementation. Storage is scoped to the app installation by the platform. */
export class KvsRepository implements Repository {
  async get<T>(key: string): Promise<T | undefined> {
    return kvs.get<T>(key);
  }

  async create<T>(key: string, value: T): Promise<boolean> {
    try {
      await kvs.set(key, value, { keyPolicy: "FAIL_IF_EXISTS" });
      return true;
    } catch (error) {
      if (isKeyExists(error)) return false;
      throw error;
    }
  }

  async put<T>(key: string, value: T): Promise<void> {
    await kvs.set(key, value);
  }

  async delete(key: string): Promise<void> {
    await kvs.delete(key);
  }

  async list<T>(
    prefix: string,
    options: ListOptions = {},
  ): Promise<ListResult<T>> {
    let query = kvs
      .query()
      .where("key", WhereConditions.beginsWith(prefix))
      .limit(options.limit ?? 25);
    if (options.cursor) query = query.cursor(options.cursor);
    const page = await query.getMany<T>();
    const entries: Entry<T>[] = page.results.map((result) => ({
      key: result.key,
      value: result.value,
    }));
    return { entries, nextCursor: page.nextCursor ?? null };
  }

  async acquireLock(
    key: string,
    ttlSeconds: number,
  ): Promise<(() => Promise<void>) | null> {
    try {
      await kvs.set(
        key,
        { at: Date.now() },
        {
          keyPolicy: "FAIL_IF_EXISTS",
          ttl: { value: ttlSeconds, unit: "SECONDS" },
        },
      );
    } catch (error) {
      if (isKeyExists(error)) return null;
      throw error;
    }
    return async () => {
      await kvs.delete(key);
    };
  }
}

function isKeyExists(error: unknown): boolean {
  const e = error as {
    code?: string;
    message?: string;
    responseDetails?: { status?: number };
  } | null;
  const status = e?.responseDetails?.status;
  return (
    status === 409 ||
    /EXIST/i.test(String(e?.code ?? "")) ||
    /already exists|FAIL_IF_EXISTS|KEY_EXISTS/i.test(String(e?.message ?? ""))
  );
}

