import { sandboxBlocks } from "@/lib/sandbox";
import { rateLimitDurable, clientIp } from "@/lib/rate-limit";
import { NextResponse } from "next/server";
import { verifyCurrentTotp, confirmTotpForCurrent, disableTotpForCurrent, getRole, getTotpStatusForCurrent, isAuthed, regenerateRecoveryCodesForCurrent, startTotpForCurrent } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";

/** 2FA for whoever is signed in: the owner (config) or a team member (their own
 *  user record). Any authenticated admin can manage their OWN second factor. */
export async function GET() {
  if (!(await isAuthed())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json(await getTotpStatusForCurrent());
}

export async function POST(request: Request) {
  if (!(await isAuthed())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (sandboxBlocks("manage-2fa")) return NextResponse.json({error:"Disabled in sandbox"},{status:403});
  const role = await getRole();
  if (!await rateLimitDurable(`2fa:${clientIp(request)}`, 8)) return NextResponse.json({ error: "Too many attempts" }, { status: 429 });
  const body = await request.json().catch(() => ({}));

  if (body.action === "start") {
    if ((await getTotpStatusForCurrent()).enabled) return NextResponse.json({ error: "2FA already enabled" }, { status: 409 });
    const setup = await startTotpForCurrent();
    if (!setup) return NextResponse.json({ error: "Could not start setup" }, { status: 400 });
    return NextResponse.json(setup);
  }
  if (body.action === "confirm") {
    const recoveryCodes = await confirmTotpForCurrent(String(body.code ?? ""));
    if (recoveryCodes) await logAudit({ action: "2fa_enabled", role });
    return NextResponse.json({ ok: !!recoveryCodes, recoveryCodes }, { status: recoveryCodes ? 200 : 422 });
  }
  if (body.action === "recovery") {
    if (!await verifyCurrentTotp(String(body.code ?? ""))) return NextResponse.json({ error: "Current authenticator code required" }, { status: 403 });
    const recoveryCodes = await regenerateRecoveryCodesForCurrent();
    if (!recoveryCodes) return NextResponse.json({ error: "2FA is not enabled" }, { status: 409 });
    await logAudit({ action: "2fa_recovery_codes_regenerated", role });
    return NextResponse.json({ ok: true, recoveryCodes });
  }
  if (body.action === "disable") {
    if (!await verifyCurrentTotp(String(body.code??""))) return NextResponse.json({error:"Current authenticator code required"},{status:403});
    await disableTotpForCurrent();
    await logAudit({ action: "2fa_disabled", role });
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
