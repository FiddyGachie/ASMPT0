import ResolverImport from "@forge/resolver";
import { buildCtx, contextShape, run, type ForgeRequestContext } from "./resolvers/runtime";
import { ROUTES } from "./resolvers/routes";
import { handleSourceEvent, reconcile } from "./services/eventService";

// The package sets __esModule; bundlers differ on default-import interop, so accept both shapes.
const Resolver =
  (ResolverImport as unknown as { default?: typeof ResolverImport }).default ??
  ResolverImport;
const resolver = new Resolver();

for (const [name, fn] of Object.entries(ROUTES)) {
  resolver.define(
    name,
    async ({
      payload,
      context,
    }: {
      payload: unknown;
      context: ForgeRequestContext;
    }) => {
      const ctx = buildCtx(context);
      return run(ctx, () => fn(ctx, payload));
    },
  );
}

/** Capability report for the UI: honest about optional integrations. */
resolver.define(
  "app.capabilities",
  async ({ context }: { context: ForgeRequestContext }) => {
    const ctx = buildCtx(context);
    return run(ctx, async () => ({
      rovo: ctx.features.rovo,
      teamworkGraph: ctx.features.teamworkGraph,
      mcp: false,
      accountPresent: Boolean(ctx.accountId),
    }));
  },
);

/**
 * Invocation diagnostics (safe): which identity locations were present and which features are on.
 * Only booleans and key names are returned; no identifiers, tokens or content. Used to debug
 * MCP/Rovo invocations that arrive without a recognisable account ID.
 */
resolver.define(
  "app.diagnostics",
  async ({ context }: { context: ForgeRequestContext }) => {
    const ctx = buildCtx(context);
    return {
      ok: true,
      data: {
        accountResolved: ctx.accountId.length > 0,
        identityShape: contextShape(context),
        features: ctx.features,
        siteIdPresent: ctx.siteId !== null,
        installationIdPresent: ctx.installationId !== "unknown-installation",
      },
      meta: { requestId: ctx.correlationId },
    };
  },
);

export const handler = resolver.getDefinitions();

/** Product event trigger (Jira issue / Confluence page updates). Runs without a user context. */
export async function eventHandler(event: unknown): Promise<void> {
  const ctx = buildCtx(undefined, { accountId: "system" });
  try {
    const result = await handleSourceEvent(ctx, event);
    ctx.log.info("source event processed", {
      handled: result.handled,
      reason: result.reason,
      workspaces: result.workspaces,
    });
  } catch (error) {
    ctx.log.error("source event failed", {
      name: error instanceof Error ? error.name : "unknown",
    });
  }
}

/** Scheduled reconciliation. Runs without a user context and uses metadata-only probes. */
export async function reconcileHandler(): Promise<void> {
  const ctx = buildCtx(undefined, { accountId: "system" });
  try {
    const summary = await reconcile(ctx);
    ctx.log.info("reconcile complete", { ...summary });
  } catch (error) {
    ctx.log.error("reconcile failed", {
      name: error instanceof Error ? error.name : "unknown",
    });
  }
}

export * from "./rovo";

