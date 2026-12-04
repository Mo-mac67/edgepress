import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { getAdminUsername, getRole, hasAdminTab } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { getPages, mapPages } from "@/lib/cms-store";
import { canPublish } from "@/lib/publishing";
import { getSections, removeSection, updateSection } from "@/lib/section-library";
import { detachSynced, pagesUsing, sectionBlocks } from "@edgepress/core/sections";

type Ctx = { params: Promise<{ id: string }> };

/**
 * PATCH { name?, draft?, publish?, discard? }: rename, save the working copy (what the editor canvas shows),
 * publish it (every page that uses the section changes for visitors) or drop it. Publishing needs the right to
 * publish pages (the owner, or a team member when approval is not required).
 */
export async function PATCH(request: Request, { params }: Ctx) {
  if (!(await hasAdminTab("pages"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const publish = body?.publish === true;
  if (publish && !(await canPublish())) return NextResponse.json({ error: "Publishing a synced section needs the owner's approval: ask the owner to publish it" }, { status: 403 });
  const by = String((await getAdminUsername()) ?? "member");
  const result = await updateSection(id, { name: body?.name, draft: body?.draft, publish, discard: body?.discard === true }, by);
  if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
  if (publish) await logAudit({ action: "section_publish", role: await getRole(), detail: result.name });
  else if (body?.name !== undefined) await logAudit({ action: "section_rename", role: await getRole(), detail: result.name });
  const usedOn = pagesUsing(await getPages(), id).map((p) => ({ id: p.id, title: p.title, slug: p.slug, live: p.status === "published" }));
  return NextResponse.json({ section: { ...result, usedOn } });
}

/**
 * Deletes a section. Pages that use it synced keep what it shows as blocks of their own (live pages keep the
 * live version, working copies the working copy), so nothing changes for visitors; that rewrites those pages,
 * so it needs the right to publish.
 */
export async function DELETE(_request: Request, { params }: Ctx) {
  if (!(await hasAdminTab("pages"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const section = (await getSections()).find((s) => s.id === id);
  if (!section) return NextResponse.json({ error: "Section not found" }, { status: 404 });
  const using = pagesUsing(await getPages(), id);
  if (using.length && !(await canPublish())) return NextResponse.json({ error: "This section is used on pages: ask the owner to delete it" }, { status: 403 });
  const fresh = () => randomUUID().replace(/-/g, "").slice(0, 10);
  const ids = new Set(using.map((p) => p.id));
  const pages = ids.size
    ? await mapPages((p) => {
      if (!ids.has(p.id)) return null;
      const live = sectionBlocks(section), working = sectionBlocks(section, true);
      return {
        ...p,
        blocks: detachSynced(p.blocks ?? [], id, live, fresh),
        ...(p.staged?.blocks ? { staged: { ...p.staged, blocks: detachSynced(p.staged.blocks, id, working, fresh) } } : {}),
      };
    })
    : 0;
  await removeSection(id);
  await logAudit({ action: "section_delete", role: await getRole(), detail: `${section.name}${pages ? ` (kept as blocks on ${pages} page${pages === 1 ? "" : "s"})` : ""}` });
  return NextResponse.json({ ok: true, pages });
}
