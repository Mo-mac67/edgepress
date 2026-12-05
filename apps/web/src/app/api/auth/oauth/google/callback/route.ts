import { cookies } from "next/headers";
import { safeEqual } from "@/lib/security";
import { NextResponse } from "next/server";
import { signInAsOwnerSso, getAdminPath } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { allowedEmails, googleEmailFromCode, googleOAuthCookie, isValidState, oauthGoogleEnabled } from "@/lib/oauth";
import { trustedSiteOrigin } from "@/lib/site-origin";
import { isLocale } from "@/i18n/config";

export const dynamic = "force-dynamic";

/** Completes Google sign-in: verify state, exchange the code, check the email
 *  allowlist, then start an owner session. Failures land back on /${locale}/${path}. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin = trustedSiteOrigin(request.url);
  if (!origin) return NextResponse.json({ error: "Set a trusted SITE_URL before enabling SSO" }, { status: 409 });
  const path = await getAdminPath();
  const configuredLocale = process.env.EDGEPRESS_DEFAULT_LOCALE ?? "";
  const locale = isLocale(configuredLocale) ? configuredLocale : "en";
  const fail = (reason: string) => NextResponse.redirect(`${origin}/${locale}/${path}?sso=${reason}`);

  if (!oauthGoogleEnabled()) return fail("off");
  const jar = await cookies();
  const { name, secure } = googleOAuthCookie(origin);
  const [state, verifier] = (jar.get(name)?.value ?? "").split(":");
  jar.set(name, "", { httpOnly: true, sameSite: "lax", secure, path: "/", maxAge: 0 });
  if (!isValidState(state) || !safeEqual(state, url.searchParams.get("state") ?? "") || !/^[A-Za-z0-9_-]{43}$/.test(verifier ?? "")) {
    return fail("state");
  }
  const code = url.searchParams.get("code");
  if (!code) return fail("denied");

  const email = await googleEmailFromCode(code, `${origin}/api/auth/oauth/google/callback`, verifier).catch(() => null);
  if (!email) return fail("google");
  if (!allowedEmails().includes(email)) {
    await logAudit({ action: "sso_rejected", role: null });
    return fail("email");
  }
  if (!(await signInAsOwnerSso())) return fail("setup");
  await logAudit({ action: "sso_login", role: "super" });
  return NextResponse.redirect(`${origin}/${locale}/${path}`);
}
