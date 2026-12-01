import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { approvePage, rejectPage, rollbackLastPublish } from "@/lib/publishing";
import { pingIndexNow } from "@/lib/seo";

/** Owner decisions on a page: { action: "approve" | "reject" | "rollback", note? }. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Only the owner can approve or roll back" }, { status: 403 });
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as { action?: string; note?: string };
  const page = body.action === "approve" ? await approvePage(id)
    : body.action === "reject" ? await rejectPage(id, typeof body.note === "string" ? body.note : undefined)
    : body.action === "rollback" ? await rollbackLastPublish(id)
    : undefined;
  if (page === undefined) return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  if (!page) return NextResponse.json({ error: body.action === "rollback" ? "Nothing to roll back" : "Page not found" }, { status: 404 });
  if (page.status === "published") await pingIndexNow(page.slug).catch(() => {});
  return NextResponse.json({ page });
}
