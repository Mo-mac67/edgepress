import { NextResponse } from "next/server";
import { getAdminUsername, getRole, hasAdminTab } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { getPages } from "@/lib/cms-store";
import { canPublish } from "@/lib/publishing";
import { createSection, getSections } from "@/lib/section-library";
import { pagesUsing } from "@edgepress/core/sections";

/**
 * 4.0 section library: GET lists the sections with the pages that use them (synced); POST saves blocks as a new
 * section ({ name, blocks }). Anyone who may edit pages may save and use sections; publishing changes to a synced
 * section follows the page rules (see [id]).
 */
export async function GET() {
  if (!(await hasAdminTab("pages"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const [sections, pages, mayPublish] = await Promise.all([getSections(), getPages(), canPublish()]);
  return NextResponse.json({
    mayPublish,
    sections: sections.map((s) => ({
      ...s,
      usedOn: pagesUsing(pages, s.id).map((p) => ({ id: p.id, title: p.title, slug: p.slug, live: p.status === "published" })),
    })),
  });
}

export async function POST(request: Request) {
  if (!(await hasAdminTab("pages"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const by = String((await getAdminUsername()) ?? "member");
  const result = await createSection({ name: body?.name, blocks: body?.blocks, by });
  if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
  await logAudit({ action: "section_create", role: await getRole(), detail: result.name });
  return NextResponse.json({ section: { ...result, usedOn: [] } }, { status: 201 });
}
