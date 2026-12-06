import { appSecret, safeEqual } from "./security";
import "server-only";
import { createHash, createHmac, randomBytes } from "node:crypto";

/**
 * "Sign in with Google" for the admin — BYOK OAuth (the owner creates their
 * own Google OAuth client; nothing ships pre-wired). Enabled only when all
 * three env vars are set:
 *   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET,
 *   OAUTH_ALLOWED_EMAILS  (comma-separated owner emails — the allowlist)
 * Google can sign in the owner only when owner authenticator 2FA is disabled.
 */

export function oauthGoogleEnabled(): boolean {
  return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.OAUTH_ALLOWED_EMAILS);
}

export function allowedEmails(): string[] {
  return (process.env.OAUTH_ALLOWED_EMAILS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

// ─── CSRF state (signed, stateless — survives multi-isolate Workers) ────
const secret = () => appSecret();

export function makeState(nowMs = Date.now()): string {
  const ts = `${nowMs}-${randomBytes(16).toString("hex")}`;
  const sig = createHmac("sha256", secret()).update(`oauth:${ts}`).digest("hex").slice(0, 24);
  return `${ts}.${sig}`;
}

export function isValidState(state: string | null, nowMs = Date.now(), maxAgeMs = 10 * 60_000): boolean {
  if (!state) return false;
  if (!/^\d{1,16}-[a-f0-9]{32}\.[a-f0-9]{24}$/.test(state)) return false;
  const [ts, sig] = state.split(".");
  if (!ts || !sig) return false;
  const expected = createHmac("sha256", secret()).update(`oauth:${ts}`).digest("hex").slice(0, 24);
  if (!safeEqual(sig, expected)) return false;
  const age = nowMs - Number(ts.split("-")[0]);
  return Number.isFinite(age) && age >= 0 && age <= maxAgeMs;
}

// ─── Google endpoints (plain fetch, no SDK) ─────────────
export function googleOAuthCookie(origin: string): { name: string; secure: boolean } {
  const secure = origin.startsWith("https://");
  return { name: secure ? "__Host-edgepress_google" : "edgepress_google", secure };
}

export function makeCodeVerifier(): string {
  return randomBytes(32).toString("base64url");
}

export function googleAuthUrl(redirectUri: string, state: string, verifier: string): string {
  const p = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email",
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

/** Exchanges the auth code and returns the verified account email, or null. */
export async function googleEmailFromCode(code: string, redirectUri: string, verifier: string): Promise<string | null> {
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: redirectUri,
      code_verifier: verifier,
      grant_type: "authorization_code",
    }).toString(),
  });
  const token = await tokenRes.json().catch(() => null);
  if (!tokenRes.ok || !token?.access_token) return null;
  // userinfo over TLS with the token we just obtained = verified email.
  const infoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${token.access_token}` },
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
  });
  const info = await infoRes.json().catch(() => null);
  if (!infoRes.ok || !info?.email || info.email_verified !== true) return null;
  return String(info.email).toLowerCase();
}
