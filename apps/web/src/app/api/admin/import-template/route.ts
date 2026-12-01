import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { getRole } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { importHtmlPages } from "@/lib/cms-store";
import { putMedia } from "@/lib/media-r2";
import { readBoundedBody, RequestBodyTooLarge } from "@/lib/request-body";
import { TEMPLATE_ASSET_TYPES, validTemplateAsset } from "@/lib/template-assets";
import { isLocale } from "@/i18n/config";

export const dynamic = "force-dynamic";

const MAX_PAGES = 100;
const MAX_PAGE_BYTES = 1_500_000;
const MAX_TOTAL_BYTES = 12 * 1024 * 1024;

/**
 * Template ZIP import (the browser reads the ZIP; see lib/template-zip.ts). Owner only.
 *   multipart { action: "asset", file } — a stylesheet, font or SVG, stored once under its own hash.
 *     (Images and video go through the normal Media upload.)
 *   JSON { action: "pages", locale, name, pages: [{ title, slug, html }] } — the pages, as drafts, in one write.
 */
export async function POST(request: Request) {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Owner only" }, { status: 403 });

  if ((request.headers.get("content-type") ?? "").includes("application/json")) {
    let body: { action?: string; locale?: string; name?: string; pages?: { title?: unknown; slug?: unknown; html?: unknown }[] };
    try {
      body = JSON.parse(new TextDecoder().decode(await readBoundedBody(request, MAX_TOTAL_BYTES + 64 * 1024)));
    } catch (error) {
      if (error instanceof RequestBodyTooLarge) return NextResponse.json({ error: "The pages are larger than 12 MB together" }, { status: 413 });
      return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    }
    if (body.action !== "pages" || !Array.isArray(body.pages)) return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    if (!body.pages.length || body.pages.length > MAX_PAGES) return NextResponse.json({ error: `Send 1 to ${MAX_PAGES} pages` }, { status: 422 });
    const items = [];
    for (const p of body.pages) {
      const html = typeof p.html === "string" ? p.html : "";
      if (!html.trim() || html.length > MAX_PAGE_BYTES) return NextResponse.json({ error: "Each page must be HTML up to 1.5 MB" }, { status: 422 });
      const slug = String(p.slug ?? "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "page";
      items.push({ title: String(p.title ?? slug).slice(0, 120) || slug, slug, html });
    }
    const locale = isLocale(String(body.locale)) ? String(body.locale) : "en";
    const pages = await importHtmlPages(items, (slug) => `/${locale}${slug ? `/${slug}` : ""}`);
    await logAudit({ action: "template_import", role: "super", detail: `${String(body.name ?? "template").slice(0, 60)}: ${pages.length} page(s)` });
    return NextResponse.json({ ok: true, pages: pages.map((p) => ({ id: p.id, slug: p.slug, title: p.title.en })) });
  }

  let file: FormDataEntryValue | null;
  try {
    const raw = await readBoundedBody(request, 3 * 1024 * 1024 + 64 * 1024);
    const form = await new Response(raw, { headers: { "Content-Type": request.headers.get("content-type") ?? "" } }).formData();
    if (form.get("action") !== "asset") return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    file = form.get("file");
  } catch (error) {
    if (error instanceof RequestBodyTooLarge) return NextResponse.json({ error: "Max 3 MB" }, { status: 413 });
    return NextResponse.json({ error: "Invalid form data" }, { status: 400 });
  }
  if (!(file instanceof File)) return NextResponse.json({ error: "No file" }, { status: 400 });
  const ext = (/\.([a-z0-9]+)$/i.exec(file.name)?.[1] ?? "").toLowerCase();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const invalid = validTemplateAsset(ext, bytes);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 415 });
  const name = `${createHash("sha256").update(bytes).digest("hex").slice(0, 32)}.${ext}`;
  try {
    await putMedia(`tpl/${name}`, bytes, TEMPLATE_ASSET_TYPES[ext].split(";")[0]);
  } catch {
    return NextResponse.json({ error: "Could not save the file" }, { status: 503 });
  }
  return NextResponse.json({ url: `/api/template-asset/${name}` }, { status: 201 });
}
