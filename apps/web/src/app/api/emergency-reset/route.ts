import { NextResponse } from "next/server";
import { disableTotp, logoutEverywhere, setAdminPassword } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { clientIp, rateLimitDurable } from "@/lib/rate-limit";
import { bearer, safeEqual } from "@/lib/security";

/**
 * Last-resort owner recovery (lost authenticator, forgotten password) on any storage backend.
 * Disabled unless EDGEPRESS_RESET_TOKEN (>= 32 chars) is set on the server; remove it after use.
 *   curl -X POST $SITE/api/emergency-reset -H "Authorization: Bearer $TOKEN" -d '{"action":"disable-2fa"}'
 *   curl -X POST $SITE/api/emergency-reset -H "Authorization: Bearer $TOKEN" -d '{"action":"set-password","password":"..."}'
 */
export async function POST(request: Request) {
  const expected = process.env.EDGEPRESS_RESET_TOKEN ?? "";
  if (expected.length < 32) return NextResponse.json({ error: "Not enabled" }, { status: 404 });
  if (!(await rateLimitDurable(`reset:${clientIp(request)}`, 5, 60))) return NextResponse.json({ error: "Too many attempts" }, { status: 429 });
  const token = bearer(request);
  if (!token || !safeEqual(token, expected)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  if (body.action === "disable-2fa") {
    await disableTotp();
    await logoutEverywhere();
    await logAudit({ action: "emergency_disable_2fa", role: null });
    return NextResponse.json({ ok: true });
  }
  if (body.action === "set-password") {
    if (!(await setAdminPassword(String(body.password ?? "")))) return NextResponse.json({ error: "Password must be 12-1024 characters" }, { status: 422 });
    await logoutEverywhere();
    await logAudit({ action: "emergency_set_password", role: null });
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
