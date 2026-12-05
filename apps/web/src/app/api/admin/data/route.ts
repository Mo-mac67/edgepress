import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { dataStatus, rebuildIndex, runRecordMigrations } from "@/lib/records-migrate";
import { exportEntriesToAggregates } from "@/lib/content-store";

const ownerOnly = async () => (await getRole()) === "super";

/** Administration › Data: migration and index health. */
export async function GET() {
  if (!(await ownerOnly())) return NextResponse.json({ error: "Owner only" }, { status: 403 });
  return NextResponse.json(await dataStatus());
}

/** { action: "run" | "rebuild" | "downgrade-copy", collection? } */
export async function POST(request: Request) {
  if (!(await ownerOnly())) return NextResponse.json({ error: "Owner only" }, { status: 403 });
  const body = await request.json().catch(() => ({})) as { action?: string; collection?: string };
  if (body.action === "run") return NextResponse.json(await runRecordMigrations(500));
  if (body.action === "rebuild") {
    await rebuildIndex(typeof body.collection === "string" ? body.collection : undefined);
    await logAudit({ action: "records_rebuild", role: "super", detail: body.collection ?? "all" });
    return NextResponse.json({ ok: true, ...(await runRecordMigrations(500)) });
  }
  if (body.action === "downgrade-copy") {
    // Rollback path: writes the pre-3.3 entry documents so an older version still sees every entry.
    const n = await exportEntriesToAggregates();
    await logAudit({ action: "records_downgrade_copy", role: "super", detail: `${n} entries` });
    return NextResponse.json({ ok: true, entries: n });
  }
  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
