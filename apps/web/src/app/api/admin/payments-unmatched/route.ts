import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { listUnmatched, reviewUnmatched } from "@/lib/unmatched-payments";

export const dynamic = "force-dynamic";

export async function GET() {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Owner only" }, { status: 403 });
  return NextResponse.json({ payments: await listUnmatched() });
}

/** Mark one unmatched payment as reviewed (for example after refunding it or creating the order by hand). */
export async function POST(req: Request) {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Owner only" }, { status: 403 });
  const body = (await req.json().catch(() => null)) as { sessionId?: string; note?: string } | null;
  if (!body?.sessionId) return NextResponse.json({ error: "sessionId required" }, { status: 400 });
  const ok = await reviewUnmatched(body.sessionId, String(body.note ?? ""));
  if (ok) await logAudit({ action: "payment_unmatched_reviewed", role: "super", detail: body.sessionId.slice(0, 80) });
  return NextResponse.json({ ok });
}
