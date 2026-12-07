import { NextResponse } from "next/server";
import { getRole, listStaffTabPermissions, setStaffTabPermissions } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";

export async function GET() {
  if ((await getRole()) !== "super") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  return NextResponse.json({ admins: await listStaffTabPermissions() });
}

export async function POST(request: Request) {
  if ((await getRole()) !== "super") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const body = await request.json().catch(() => ({}));
  const id = body?.id;
  if (typeof id !== "string" || !id || id.length > 64) {
    return NextResponse.json({ error: "Invalid staff ID" }, { status: 400 });
  }

  const tabs: unknown = body.tabs;
  if (!Array.isArray(tabs) || tabs.length > 32 || !tabs.every((tab: unknown) => typeof tab === "string")) {
    return NextResponse.json({ error: "Invalid tabs" }, { status: 400 });
  }
  if (!await setStaffTabPermissions(id, tabs)) return NextResponse.json({ error: "Staff member not found" }, { status: 404 });
  await logAudit({ action: "set_tab_permissions", role: "super", detail: id });
  return NextResponse.json({ admins: await listStaffTabPermissions() });
}
