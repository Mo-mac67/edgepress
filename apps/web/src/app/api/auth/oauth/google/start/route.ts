import { NextResponse } from "next/server";
import { clientIp, publicRateLimit } from "@/lib/rate-limit";
import { isTotpEnabled } from "@/lib/admin-auth";
import { googleAuthUrl, googleOAuthCookie, makeCodeVerifier, makeState, oauthGoogleEnabled } from "@/lib/oauth";
import { trustedSiteOrigin } from "@/lib/site-origin";

export const dynamic = "force-dynamic";

/** Kicks off the Google OAuth flow with a signed CSRF state. */
export async function GET(request: Request) {
  if (!oauthGoogleEnabled() || await isTotpEnabled()) return NextResponse.json({ error: "SSO not available" }, { status: 404 });
  if (!await publicRateLimit(`oauth:${clientIp(request)}`, 10, 60_000)) {
    return NextResponse.json({ error: "Too many attempts" }, { status: 429 });
  }
  const origin = trustedSiteOrigin(request.url);
  if (!origin) return NextResponse.json({ error: "Set a trusted SITE_URL before enabling SSO" }, { status: 409 });
  const redirectUri = `${origin}/api/auth/oauth/google/callback`;
  const state = makeState();
  const verifier = makeCodeVerifier();
  const { name, secure } = googleOAuthCookie(origin);
  const response = NextResponse.redirect(googleAuthUrl(redirectUri, state, verifier));
  response.cookies.set(name, `${state}:${verifier}`, { httpOnly: true, sameSite: "lax", secure, path: "/", maxAge: 600 });
  response.headers.set("Cache-Control", "no-store");
  return response;
}
