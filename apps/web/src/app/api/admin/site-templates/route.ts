import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { getPages, getSettings } from "@/lib/cms-store";
import { SITE_TEMPLATES, siteTemplate } from "@/lib/site-templates";
import { discardTemplate, fillTemplatePage, installTemplate, makeTemplatePhoto, pendingPhotoSlots, pendingTemplate, publishTemplate } from "@/lib/site-template-install";

export const dynamic = "force-dynamic";

/** A dark background (for the "Dark" label on the template's card). */
const dark = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255) < 96;
};

/**
 * 4.0 built-in site templates (owner only).
 * GET: the library, the template waiting to be published (if any) and what the AI can do here.
 * POST { action }: "install" { id, brandName? } · "publish" · "discard" · "fill" { pageId, business } (AI texts for
 * one page) · "slots" (pictures that can be generated) · "photo" { pageId, blockId, path } (one generated picture).
 */
export async function GET() {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Owner only" }, { status: 403 });
  const { aiReady, imagesReady } = await import("@/lib/ai/engine");
  const [pending, pages, settings, ai, images] = await Promise.all([pendingTemplate(), getPages(), getSettings(), aiReady().catch(() => false), imagesReady().catch(() => false)]);
  return NextResponse.json({
    templates: SITE_TEMPLATES.map((t) => ({
      id: t.id, name: t.name, category: t.category, description: t.description, accent: t.theme.colors.accent, dark: dark(t.theme.colors.bg),
      preview: `/site-templates/${t.id}/preview.jpg`,
      pages: t.pages().map((p) => ({ slug: p.slug, title: p.slug ? p.title : "Home" })),
    })),
    pending: pending && {
      id: pending.id, name: pending.name, at: pending.at,
      pages: pending.pages.map((m) => {
        const p = pages.find((x) => x.id === m.id && !x.trashed);
        return { id: m.id, slug: m.slug, kind: m.kind, title: p ? (p.staged?.title ?? p.title).en || m.slug || "Home" : m.slug, exists: !!p };
      }),
    },
    ai: { text: ai, images },
    brandName: settings.brandName,
  });
}

export async function POST(req: Request) {
  const role = await getRole();
  if (role !== "super") return NextResponse.json({ error: "Owner only" }, { status: 403 });
  const body = (await req.json().catch(() => null)) as { action?: string; id?: string; brandName?: string; pageId?: string; business?: string; blockId?: string; path?: unknown } | null;
  try {
    switch (body?.action) {
      case "install": {
        const t = siteTemplate(String(body.id ?? ""));
        if (!t) return NextResponse.json({ error: "Unknown template" }, { status: 400 });
        const r = await installTemplate(t.id, { brandName: body.brandName, by: "super" });
        await logAudit({ action: "template_install", role, detail: `${t.name}: ${r.pages} pages (drafts)` });
        return NextResponse.json({ ok: true, ...r });
      }
      case "publish": {
        const r = await publishTemplate();
        if (!r) return NextResponse.json({ error: "No template is waiting to be published." }, { status: 404 });
        await logAudit({ action: "template_publish", role, detail: `${r.published} pages${r.design ? " + design" : ""}` });
        return NextResponse.json({ ok: true, ...r });
      }
      case "discard": {
        const ok = await discardTemplate();
        if (ok) await logAudit({ action: "template_discard", role, detail: "" });
        return NextResponse.json({ ok });
      }
      case "fill": {
        const business = String(body.business ?? "").trim();
        if (business.length < 10) return NextResponse.json({ error: "Describe your business in a sentence or two." }, { status: 422 });
        const changed = await fillTemplatePage(String(body.pageId ?? ""), business, "super");
        return NextResponse.json({ ok: true, changed });
      }
      case "slots":
        return NextResponse.json({ slots: (await pendingPhotoSlots()).map(({ pageId, blockId, path }) => ({ pageId, blockId, path })) });
      case "photo": {
        const path = Array.isArray(body.path) ? body.path.filter((k): k is string | number => typeof k === "string" || typeof k === "number") : [];
        const url = await makeTemplatePhoto({ pageId: String(body.pageId ?? ""), blockId: String(body.blockId ?? ""), path }, "super");
        return NextResponse.json({ ok: true, url });
      }
    }
    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Something went wrong" }, { status: 422 });
  }
}
