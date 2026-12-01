import { NextResponse } from "next/server";
import { isTotpEnabled } from "@/lib/admin-auth";
import { oauthGoogleEnabled } from "@/lib/oauth";
import { trustedSiteOrigin } from "@/lib/site-origin";

/** Feature flag for the login UI. */
export async function GET(request: Request) {
  const enabled = oauthGoogleEnabled() && !!trustedSiteOrigin(request.url) && !await isTotpEnabled();
  return NextResponse.json({ enabled }, { headers: { "Cache-Control": "no-store" } });
}
