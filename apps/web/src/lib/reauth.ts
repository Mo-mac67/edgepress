import "server-only";
import { NextResponse } from "next/server";
import { confirmOwner, isTotpEnabled } from "@/lib/admin-auth";
import { clientIp, rateLimitDurable } from "@/lib/rate-limit";

/** Returns an error response unless the request carries a fresh owner confirmation (see confirmOwner). */
export async function requireReauth(req: Request): Promise<NextResponse | null> {
  if (!(await rateLimitDurable("reauth:" + clientIp(req), 10, 300).catch(() => true))) {
    return NextResponse.json({ error: "Too many attempts. Wait a few minutes." }, { status: 429 });
  }
  const password = req.headers.get("x-edgepress-password") ?? "";
  const code = req.headers.get("x-edgepress-code") ?? undefined;
  if (await confirmOwner(password, code)) return null;
  return NextResponse.json({ error: "Please confirm with your password" + ((await isTotpEnabled()) ? " and authenticator code." : "."), reauth: true, totp: await isTotpEnabled() }, { status: 401 });
}
