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
