import { invoke, rovo } from "@forge/bridge";

export type ErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION_ERROR"
  | "CONFLICT_VERSION"
  | "DUPLICATE_REQUEST"
  | "SOURCE_UNAVAILABLE"
  | "SOURCE_ACCESS_LOST"
  | "RATE_LIMITED"
  | "JOB_FAILED"
  | "GRAPH_LIMIT_REACHED"
  | "APP_CONFIGURATION_REQUIRED"
  | "INTERNAL_ERROR"
  | "CLIENT_ERROR";

export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly requestId: string | null;
  constructor(
    code: ErrorCode,
    message: string,
    requestId: string | null = null,
  ) {
    super(message);
    this.code = code;
    this.requestId = requestId;
  }
}

interface Envelope<T> {
  ok: boolean;
  data?: T;
  error?: { code: ErrorCode; message: string };
  meta?: { requestId: string };
}

/** All data access goes through resolvers; the browser never touches storage or Atlassian APIs directly. */
export async function call<T>(
  name: string,
  payload: Record<string, unknown> = {},
): Promise<T> {
  let response: Envelope<T>;
  try {
    response = (await invoke(name, payload)) as Envelope<T>;
  } catch {
    throw new ApiError(
      "CLIENT_ERROR",
      "Could not reach the ASMPT0 backend. Open this page from Jira (Apps > ASMPT0).",
    );
  }
  if (!response || typeof response !== "object")
    throw new ApiError("CLIENT_ERROR", "Unexpected response from the backend.");
  if (!response.ok || response.data === undefined) {
    throw new ApiError(
      response.error?.code ?? "INTERNAL_ERROR",
      response.error?.message ?? "The request failed.",
      response.meta?.requestId ?? null,
    );
  }
  return response.data;
}

export const newKey = (): string =>
  globalThis.crypto?.randomUUID?.() ??
  `k-${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** Only http(s) URLs are rendered as links. */
export function safeHref(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:"
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

export const formatDate = (value: string | null | undefined): string => {
  if (!value) return "Never";
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? "Unknown"
    : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
};

/** Opens the Rovo chat sidebar with the ASMPT0 Investigator agent and an optional pre-filled prompt. */
export async function openRovo(prompt?: string): Promise<void> {
  const enabled = await rovo.isEnabled();
  if (!enabled) {
    throw new ApiError(
      "APP_CONFIGURATION_REQUIRED",
      "Rovo is not enabled on this site. Contact your site admin to enable Rovo, or use the ASMPT0 app directly.",
    );
  }
  await rovo.open({
    type: "forge",
    agentName: "ASMPT0 Investigator",
    agentKey: "asmpt0-investigator",
    ...(prompt ? { prompt } : {}),
  });
}
