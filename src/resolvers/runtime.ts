import { randomUUID } from "node:crypto";
import { AppError, isAppError, type ErrorCode } from "../domain/errors";
import { redact } from "../domain/text";
import { createForgePorts } from "../infra/forgeAtlassian";
import { KvsRepository } from "../infra/kvsRepository";
import {
  defaultIds,
  type Ctx,
  type Features,
  type Logger,
} from "../services/context";

export interface Envelope<T> {
  ok: true;
  data: T;
  meta: { requestId: string };
}

export interface ErrorEnvelope {
  ok: false;
  error: { code: ErrorCode; message: string };
  meta: { requestId: string };
}

export const forgeLogger = (correlationId: string): Logger => {
  const write = (
    level: string,
    message: string,
    fields?: Record<string, unknown>,
  ): void => {
    // Structured, redacted: secrets and source content keys are masked before anything is written.
    console.log(
      JSON.stringify({
        level,
        message,
        correlationId,
        ...(fields ? { fields: redact(fields) } : {}),
      }),
    );
  };
  return {
    info: (m, f) => write("info", m, f),
    warn: (m, f) => write("warn", m, f),
    error: (m, f) => write("error", m, f),
  };
};

export function readFeatures(
  env: Record<string, string | undefined> = process.env,
): Features {
  const on = (name: string): boolean => env[name] === "true";
  return {
    rovo: on("ASMPT0_FEATURE_ROVO"),
    teamworkGraph: on("ASMPT0_FEATURE_TWG"),
    mcp: false,
  };
}

export interface ForgeRequestContext {
  accountId?: string;
  installContext?: string;
  cloudId?: string;
  /** Rovo action/MCP invocations pass the calling user under several documented shapes. */
  principal?: { accountId?: string; id?: string; type?: string } | string;
  /** Older Rovo payloads nested the caller here. */
  context?: { accountId?: string; principal?: unknown };
  /** Diagnostics only: never carries content, only key names so we can see the arriving shape. */
  moduleType?: string;
}

/** Account ID from the first documented location it appears in. Covers UI resolver, Rovo action and MCP tool calls. */
export function accountIdFrom(
  context: ForgeRequestContext | undefined,
  overrides: { accountId?: string } = {},
): string {
  if (overrides.accountId) return overrides.accountId;
  if (!context) return "";
  const direct = context.accountId;
  if (typeof direct === "string" && direct.length > 0) return direct;
  const nested = context.context?.accountId;
  if (typeof nested === "string" && nested.length > 0) return nested;
  const principal = context.principal;
  if (typeof principal === "string" && principal.length > 0) return principal;
  if (principal && typeof principal === "object") {
    const id = principal.accountId ?? principal.id;
    if (typeof id === "string" && id.length > 0) return id;
  }
  const nestedPrincipal = context.context?.principal;
  if (
    nestedPrincipal &&
    typeof nestedPrincipal === "string" &&
    nestedPrincipal.length > 0
  )
    return nestedPrincipal;
  if (nestedPrincipal && typeof nestedPrincipal === "object") {
    const p = nestedPrincipal as { accountId?: string; id?: string };
    const id = p.accountId ?? p.id;
    if (typeof id === "string" && id.length > 0) return id;
  }
  return "";
}

/** Site (cloud) ID from the Forge context: cloudId, else the site ARI in installContext (ari:cloud:jira::site/{id}). */
export function siteIdFrom(
  context: ForgeRequestContext | undefined,
): string | null {
  const direct = context?.cloudId;
  if (direct && /^[0-9a-fA-F-]{8,64}$/.test(direct)) return direct;
  const match = /::site\/([0-9a-fA-F-]{8,64})$/.exec(
    context?.installContext ?? "",
  );
  return match?.[1] ?? null;
}

export function buildCtx(
  context: ForgeRequestContext | undefined,
  overrides: { accountId?: string } = {},
): Ctx {
  const correlationId = `req_${randomUUID()}`;
  return {
    repo: new KvsRepository(),
    ports: createForgePorts(),
    accountId: accountIdFrom(context, overrides),
    installationId: context?.installContext ?? "unknown-installation",
    siteId: siteIdFrom(context),
    correlationId,
    now: () => new Date(),
    newId: defaultIds,
    log: forgeLogger(correlationId),
    features: readFeatures(),
  };
}

/** Safe diagnostic payload: which identity locations were present on the invocation. Key names only, no values. */
export function contextShape(
  context: ForgeRequestContext | undefined,
): Record<string, boolean> {
  if (!context) return { context: false };
  return {
    accountId:
      typeof context.accountId === "string" && context.accountId.length > 0,
    principal: context.principal !== undefined,
    nestedContext: context.context !== undefined,
    nestedAccountId:
      typeof context.context?.accountId === "string" &&
      (context.context?.accountId ?? "").length > 0,
    cloudId: typeof context.cloudId === "string" && context.cloudId.length > 0,
    moduleType: typeof context.moduleType === "string",
  };
}

/** Maps any thrown value to a safe envelope. Stack traces and provider bodies never reach the browser. */
export function toErrorEnvelope(error: unknown, ctx: Ctx): ErrorEnvelope {
  if (isAppError(error))
    return {
      ok: false,
      error: { code: error.code, message: error.message },
      meta: { requestId: ctx.correlationId },
    };
  ctx.log.error("unhandled error", {
    name: error instanceof Error ? error.name : "unknown",
  });
  return {
    ok: false,
    error: {
      code: "INTERNAL_ERROR",
      message: "Something went wrong. Reference " + ctx.correlationId,
    },
    meta: { requestId: ctx.correlationId },
  };
}

export async function run<T>(
  ctx: Ctx,
  work: () => Promise<T>,
): Promise<Envelope<T> | ErrorEnvelope> {
  try {
    if (!ctx.accountId)
      throw new AppError(
        "UNAUTHENTICATED",
        "Sign in to Atlassian to use ASMPT0.",
      );
    return {
      ok: true,
      data: await work(),
      meta: { requestId: ctx.correlationId },
    };
  } catch (error) {
    return toErrorEnvelope(error, ctx);
  }
}
