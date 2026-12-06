import { createHash } from "node:crypto";

// Fixed-window limiter. In-memory buckets are exact on a single Node instance; on Cloudflare the
// AUTH_RATE_LIMIT / PUBLIC_RATE_LIMIT bindings add a cross-isolate limit on top.
const buckets = new Map<string, { count: number; resetAt: number }>();
/** Untrusted identities (no proxy configured) are shared by many visitors, so they get proportionally more. */
const UNTRUSTED_MULTIPLIER = 10;

export function rateLimit(key: string, limit = 20, windowMs = 60_000): boolean {
  if (key.includes("untrusted:")) limit *= UNTRUSTED_MULTIPLIER;
  const now = Date.now();
  if (buckets.size >= 10000) {
    for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
    if (buckets.size >= 10000 && !buckets.has(key)) return false;
  }
  const b = buckets.get(key);
  if (!b || now > b.resetAt) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (b.count >= limit) return false;
  b.count++;
  return true;
}

const onCloudflare = () => ["kv", "d1"].includes(process.env.EDGEPRESS_STORAGE ?? "");

/** Trusted reverse-proxy hops (EDGEPRESS_TRUST_PROXY=1 means one proxy); 0 = none. */
export function trustedProxyHops(): number {
  const hops = Number(process.env.EDGEPRESS_TRUST_PROXY);
  return Number.isInteger(hops) && hops > 0 && hops <= 5 ? hops : 0;
}

/**
 * Rate-limit identity. Never one value shared by every visitor:
 * Cloudflare -> cf-connecting-ip; EDGEPRESS_TRUST_PROXY=<hops> -> x-real-ip, else rightmost-Nth x-forwarded-for;
 * otherwise an "untrusted:" browser fingerprint (higher limits; login also uses a signed per-device cookie).
 */
export function clientIp(req: Request): string {
  const h = req.headers;
  if (onCloudflare()) {
    const ip = h.get("cf-connecting-ip")?.trim();
    if (ip) return ip;
  } else if (trustedProxyHops()) {
    const real = h.get("x-real-ip")?.trim();
    if (real) return real;
    const hops = (h.get("x-forwarded-for") ?? "").split(",").map((p) => p.trim()).filter(Boolean);
    const hop = hops[hops.length - trustedProxyHops()];
    if (hop) return hop;
  }
  return "untrusted:" + createHash("sha256").update(`${h.get("user-agent") ?? ""}|${h.get("accept-language") ?? ""}`).digest("hex").slice(0, 16);
}

type Limiter = { limit(input: { key: string }): Promise<{ success: boolean }> };
const reported = new Set<string>();
/** Cloudflare binding check. A missing or failing binding is a configuration error: log it and rely on the
 *  in-memory limit (already applied) instead of answering every visitor with 429. */
async function bindingAllows(name: "AUTH_RATE_LIMIT" | "PUBLIC_RATE_LIMIT", key: string): Promise<boolean> {
  if (!onCloudflare()) return true;
  try {
    const cf = await import("@opennextjs/cloudflare");
    const limiter = (cf.getCloudflareContext().env as Record<string, unknown>)[name] as Limiter | undefined;
    if (!limiter) throw new Error(`binding ${name} is not configured`);
    return (await limiter.limit({ key })).success;
  } catch (error) {
    if (!reported.has(name)) {
      reported.add(name);
      console.error(`[edgepress] rate-limit ${name} unavailable (configuration error, falling back to per-isolate limits):`, error instanceof Error ? error.message : error);
    }
    return true;
  }
}

/** Sensitive, low-volume routes (login, setup, 2FA, resets). */
export async function rateLimitDurable(key: string, limit = 10, windowSec = 60): Promise<boolean> {
  return rateLimit(key, limit, windowSec * 1000) && bindingAllows("AUTH_RATE_LIMIT", key);
}

/** Public endpoints (forms, leads, comments, tracking). */
export async function publicRateLimit(key: string, limit = 20, windowMs = 60_000): Promise<boolean> {
  return rateLimit(key, limit, windowMs) && bindingAllows("PUBLIC_RATE_LIMIT", key);
}
