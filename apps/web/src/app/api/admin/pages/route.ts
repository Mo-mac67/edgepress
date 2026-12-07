import { NextResponse } from "next/server";
import { hasAdminTab } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { blankPage, getPages, pageSlugTaken, savePage } from "@/lib/cms-store";
import { getRole } from "@/lib/admin-auth";
import { randomUUID } from "node:crypto";
import { cloneBlock } from "@edgepress/core/block-tree";
import { pageLayout } from "@edgepress/core/page-layouts";

export async function GET() {
  if (!(await hasAdminTab("pages"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const pages = await getPages();
  // Team members under "Require approval" keep editing their staged version; the owner sees the live page
  // with its `staged` changes alongside, to preview and approve.
  const { canPublish, withStaged } = await import("@/lib/publishing");
  return NextResponse.json({ pages: (await canPublish()) ? pages : pages.map((p) => withStaged(p)) });
}

export async function POST(request: Request) {
  if (!(await hasAdminTab("pages"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const slug = String(body.slug ?? "").trim().toLowerCase().replace(/[^a-z0-9/-]/g, "-").replace(/^\/+|\/+$/g, "");
  const title = String(body.title ?? "Untitled").trim().slice(0, 120);
  if (!slug) return NextResponse.json({ error: "Slug required" }, { status: 422 });
  // Refuse up front so the owner can pick another address, rather than letting
  // the store silently rename this to "<slug>-2". Trashed pages don't reserve
  // their slug — the store agrees, so deleting and recreating a page works.
  if (await pageSlugTaken(slug)) return NextResponse.json({ error: "Slug already exists" }, { status: 409 });
  const rawHtml = typeof body.rawHtml === "string" && body.rawHtml.trim() ? String(body.rawHtml).slice(0, 900_000) : undefined;
  let page = blankPage(slug, title, rawHtml);
  // 4.0: start from a copy of another page (what the editor shows: its working copy if it has one) or a layout.
  const from = (body.from && typeof body.from === "object" ? body.from : {}) as { pageId?: unknown; layout?: unknown };
  if (typeof from.pageId === "string") {
    const src = (await getPages()).find((p) => p.id === from.pageId && !p.trashed);
    if (!src) return NextResponse.json({ error: "The page to copy was not found" }, { status: 404 });
    const v = { ...src, ...(src.staged ?? {}) };
    const fresh = () => randomUUID().replace(/-/g, "").slice(0, 10);
    page = {
      ...page, blocks: (v.blocks ?? []).map((b) => cloneBlock(b, fresh)),
      ...(v.mode === "html" ? { mode: "html" as const, rawHtml: v.rawHtml, rawHtmlI18n: v.rawHtmlI18n, hideChrome: v.hideChrome, htmlForms: v.htmlForms, htmlScripts: v.htmlScripts } : {}),
    };
  } else if (typeof from.layout === "string") {
    const l = pageLayout(from.layout);
    if (!l) return NextResponse.json({ error: "Unknown layout" }, { status: 422 });
    page = { ...page, blocks: l.blocks() };
  }
  await savePage(page);
  await logAudit({ action: "page_create", role: await getRole(), detail: typeof from.pageId === "string" ? `${slug} (copy of a page)` : typeof from.layout === "string" ? `${slug} (layout ${from.layout})` : slug });
  return NextResponse.json({ page }, { status: 201 });
}
