import { NextResponse } from "next/server";
import { getAdminUsername, getRole, hasAdminTab } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { getRevisions, restoreRevisionToDraft } from "@/lib/cms-store";
import { canPublish, withStaged } from "@/lib/publishing";

/** List the saved version history for a page. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await hasAdminTab("pages"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  return NextResponse.json({ revisions: await getRevisions(id) });
}

/** Restore a revision into the working copy (3.7): visitors see it only after Publish, so team members may do
 *  this too (their Publish asks for approval as usual). The working copy it replaces stays in the history. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await hasAdminTab("pages"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const page = await restoreRevisionToDraft(id, String(body.revisionId ?? ""), String((await getAdminUsername()) ?? "member"), await canPublish());
  if (!page) return NextResponse.json({ error: "Revision not found" }, { status: 404 });
  await logAudit({ action: "page_restore", role: await getRole(), detail: page.slug || "home" });
  return NextResponse.json({ page: withStaged(page), rev: page.rev ?? 0, hasDraft: !!page.staged });
}
