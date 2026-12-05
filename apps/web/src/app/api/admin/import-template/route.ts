import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { getRole } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { importHtmlPages } from "@/lib/cms-store";
import { createForm, getForms, type FormField } from "@/lib/forms-store";
import { getRedirects, saveRedirects } from "@/lib/redirects-store";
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
 *   JSON { action: "pages", locale, name, pages: [{ title, slug, html, home?, description?, forms?, path? }] } — the pages,
 *     as drafts, in one write. 3.8: the template's index.html becomes the home page's working copy (the live home
 *     is untouched until Publish); its forms become EdgePress forms; old "about.html" addresses redirect to the
 *     new pages; meta descriptions become the pages' SEO text.
 */
export async function POST(request: Request) {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Owner only" }, { status: 403 });

  if ((request.headers.get("content-type") ?? "").includes("application/json")) {
    let body: { action?: string; locale?: string; name?: string; redirects?: boolean; pages?: { title?: unknown; slug?: unknown; html?: unknown; home?: unknown; description?: unknown; path?: unknown; forms?: unknown }[] };
    try {
      body = JSON.parse(new TextDecoder().decode(await readBoundedBody(request, MAX_TOTAL_BYTES + 64 * 1024)));
    } catch (error) {
      if (error instanceof RequestBodyTooLarge) return NextResponse.json({ error: "The pages are larger than 12 MB together" }, { status: 413 });
      return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    }
    if (body.action !== "pages" || !Array.isArray(body.pages)) return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    if (!body.pages.length || body.pages.length > MAX_PAGES) return NextResponse.json({ error: `Send 1 to ${MAX_PAGES} pages` }, { status: 422 });
    const items = [];
    const locale = isLocale(String(body.locale)) ? String(body.locale) : "en";
    // Forms first: each gets its own address, and the pages post to it.
    const taken = new Set((await getForms()).map((f) => f.slug));
    const formUrls = new Map<string, string>();
    const createdForms: string[] = [];
    const templateName = String(body.name ?? "template").slice(0, 40);
    for (const [pi, p] of body.pages.entries()) {
      const forms = Array.isArray(p.forms) ? (p.forms as { fields?: unknown; submitLabel?: unknown }[]).slice(0, 5) : [];
      for (const [fi, f] of forms.entries()) {
        const fields = (Array.isArray(f.fields) ? f.fields : []).slice(0, 30) as FormField[];
        if (!fields.length) continue;
        const base = `${String(p.slug ?? "page") || "home"}-form${fi ? `-${fi + 1}` : ""}`.toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 50);
        let slug = base;
        for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
        const made = await createForm({ name: `${templateName}: ${String(p.title ?? p.slug ?? "page").slice(0, 30)}${fi ? ` (${fi + 1})` : ""}`, slug, fields, submitLabel: String(f.submitLabel ?? "Send").slice(0, 40) });
        if ("error" in made) continue;
        taken.add(made.slug);
        createdForms.push(made.slug);
        formUrls.set(`${pi}_${fi}`, `/api/forms/${made.slug}?back=1`);
      }
    }
    for (const [pi, p] of body.pages.entries()) {
      let html = typeof p.html === "string" ? p.html : "";
      if (!html.trim() || html.length > MAX_PAGE_BYTES) return NextResponse.json({ error: "Each page must be HTML up to 1.5 MB" }, { status: 422 });
      let forms = false;
      html = html.replace(/__EP_FORM_(\d+)_(\d+)__/g, (_m, a: string, b: string) => { const u = Number(a) === pi ? formUrls.get(`${a}_${b}`) : undefined; if (u) forms = true; return u ?? "#"; });
      const slug = String(p.slug ?? "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "page";
      const description = typeof p.description === "string" ? p.description.slice(0, 300) : "";
      items.push({ title: String(p.title ?? slug).slice(0, 120) || slug, slug, html, home: p.home === true, description, forms, path: typeof p.path === "string" ? p.path.slice(0, 200) : "" });
    }
    const pages = await importHtmlPages(items, (slug) => `/${locale}${slug ? `/${slug}` : ""}`, locale);
    // Old addresses of the template's pages ("/about.html", "/services/index.html") lead to the new pages.
    let redirects = 0;
    if (body.redirects !== false) {
      const existing = new Set((await getRedirects()).map((r) => r.from));
      const rules = items.flatMap((it, i) => {
        const to = `/${locale}${pages[i].slug ? `/${pages[i].slug}` : ""}`;
        const from = `/${it.path.replace(/^\/+/, "")}`;
        const list = it.path && !it.home ? [from, ...(/\/index\.html?$/i.test(from) ? [from.replace(/index\.html?$/i, "")] : [])] : [];
        return list.filter((f) => f.length > 1 && !existing.has(f) && /^\/[\w./-]+$/.test(f)).map((f) => ({ from: f, to, code: 301 }));
      });
      if (rules.length) redirects = (await saveRedirects(rules)).created;
    }
    await logAudit({ action: "template_import", role: "super", detail: `${String(body.name ?? "template").slice(0, 60)}: ${pages.length} page(s), ${createdForms.length} form(s)` });
    return NextResponse.json({ ok: true, pages: pages.map((p) => ({ id: p.id, slug: p.slug, title: p.title.en, home: p.slug === "" })), forms: createdForms, redirects });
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
