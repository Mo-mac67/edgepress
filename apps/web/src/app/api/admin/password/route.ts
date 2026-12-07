import { NextResponse } from "next/server";
import { getRole, setAdminPassword, setAuthCookie, verifyPassword } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { sandboxBlocks } from "@/lib/sandbox";
export async function POST(request: Request) {
  if (await getRole() !== "super" || sandboxBlocks("change-password")) return NextResponse.json({ error: "Owner only" }, { status: 403 });
  const { current, next } = await request.json().catch(() => ({}));
  if (await verifyPassword(String(current ?? "")) !== "super") return NextResponse.json({ error: "Current password required" }, { status: 400 });
  if (!await setAdminPassword(String(next ?? ""))) return NextResponse.json({ error: "At least 12 characters required" }, { status: 422 });
  await setAuthCookie("super", String(next));
  await logAudit({ action: "change_password", role: "super" });
  return NextResponse.json({ ok: true });
}
