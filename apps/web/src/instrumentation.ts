export async function register() {
  if (process.env.NODE_ENV !== "production" || process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { appSecret } = await import("./lib/security");
    appSecret();
    if (!process.env.EDGEPRESS_OUTBOUND_HOSTS) console.warn("[edgepress] EDGEPRESS_OUTBOUND_HOSTS is empty: site import, outgoing webhooks and remote integrations are disabled until you list the hostnames they may reach.");
    const { trustedProxyHops } = await import("./lib/rate-limit");
    if (!["kv", "d1"].includes(process.env.EDGEPRESS_STORAGE ?? "") && !trustedProxyHops()) {
      console.warn("[edgepress] EDGEPRESS_TRUST_PROXY is not set: rate limits use browser fingerprints and per-device login cookies. Behind a proxy that sets X-Real-IP, set EDGEPRESS_TRUST_PROXY=1.");
    }
  }
}

/**
 * 4.0 error log: every server error (page, API route, server action) is stored with its reference, the digest a
 * page error shows to the visitor ("Reference: …"), for the owner's Errors view. Logging never throws.
 */
export async function onRequestError(
  err: unknown,
  request: { path: string; method: string },
  context: { routePath?: string; routeType?: "render" | "route" | "action" | "proxy" | "middleware" },
) {
  if (process.env.NEXT_RUNTIME === "edge") return;
  try {
    const { isControlFlow, recordError } = await import("./lib/error-log");
    if (isControlFlow(err)) return;
    const e = err as Error & { digest?: string };
    await recordError({
      ref: e?.digest, kind: context.routeType === "route" ? "api" : context.routeType === "action" ? "action" : "page",
      message: e?.message ?? String(err), stack: e?.stack, path: request.path, method: request.method, route: context.routePath,
    });
  } catch { /* the error log is best effort */ }
}
