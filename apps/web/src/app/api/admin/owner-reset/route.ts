import { NextResponse } from "next/server";
import { logAudit } from "@/lib/audit-store";
import { allowLogin } from "@/lib/login-throttle";
import { ownerResetOpen, resetOwnerPassword } from "@/lib/owner-reset";

export const dynamic = "force-dynamic";

/** 4.1.1 owner password reset (see lib/owner-reset.ts). GET: whether one is open (for the toolkit). POST: use it. */
export async function GET() {
  return NextResponse.json({ open: await ownerResetOpen() }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const gate = await allowLogin(request);
  if (!gate.allowed) return NextResponse.json({ error: "Too many attempts. Try again in a minute." }, { status: 429 });
  const body = (await request.json().catch(() => ({}))) as { token?: unknown; password?: unknown; disable2fa?: unknown };
  const r = await resetOwnerPassword(body);
  if (!r.ok) {
    if (r.status === 403) await logAudit({ action: "owner_reset_failed", role: null });
    return NextResponse.json({ error: r.error }, { status: r.status, headers: { "Cache-Control": "no-store" } });
  }
  await logAudit({ action: "owner_password_reset", role: "super", detail: body.disable2fa === true ? "two-factor sign-in turned off" : undefined });
  return NextResponse.json(r, { headers: { "Cache-Control": "no-store" } });
}
