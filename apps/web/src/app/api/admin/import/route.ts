import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { getRole } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { getPages, getSettings, getTheme, savePage, saveNav, saveSettings } from "@/lib/cms-store";
import { FONT_PAIRS, RADII, safeThemeFont, type NavItem, type Page, type ThemeSettings } from "@/lib/cms-types";
import { cleanBlocks } from "@edgepress/core/block-clean";
import { saveDesignDraft } from "@/lib/design-draft";

/**
 * Imports the output of tools/template-importer (import.json):
 * { theme?, pages?[], nav?, contact? }. 3.8: the theme becomes the design draft (Appearance shows it to review
 * and publish; nothing changes on the live site), blocks are checked like an editor save, pages are drafts.
 * Only design values are taken from an imported theme: never site-wide code.
 */
export async function POST(request: Request) {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });

  const result: { theme: boolean; pages: string[]; nav: boolean; contact: boolean } = {
    theme: false, pages: [], nav: false, contact: false,
  };

  if (body.theme?.colors && typeof body.theme.colors === "object") {
    const base = await getTheme();
    const t = body.theme as Partial<ThemeSettings>;
    const colors = Object.fromEntries(Object.entries(t.colors ?? {}).filter(([k, v]) => k in base.colors || ["bg", "surface", "heading", "accentInk"].includes(k) ? typeof v === "string" && v.length < 40 : false));
    const theme: ThemeSettings = {
      ...base,
      preset: "imported",
      colors: { ...base.colors, ...colors },
      fontPair: t.fontPair && t.fontPair in FONT_PAIRS ? t.fontPair : base.fontPair,
      radius: t.radius && t.radius in RADII ? t.radius : base.radius,
      headerStyle: t.headerStyle === "light" || t.headerStyle === "dark" ? t.headerStyle : base.headerStyle,
      ...(typeof t.customCss === "string" ? { customCss: t.customCss.slice(0, 100_000) } : {}),
      ...(t.tokens && typeof t.tokens === "object" ? { tokens: t.tokens } : {}),
      customFonts: { display: safeThemeFont(t.customFonts?.display), body: safeThemeFont(t.customFonts?.body) },
    };
    await saveDesignDraft({ theme }, "super", "Template import");
    result.theme = true;
  }

  if (Array.isArray(body.pages)) {
    const existing = new Set((await getPages()).map((p) => p.slug));
    for (const raw of body.pages.slice(0, 20)) {
      if (!raw || !Array.isArray(raw.blocks)) continue;
      let slug = String(raw.slug ?? "").toLowerCase().replace(/[^a-z0-9/-]/g, "-").replace(/^-+|-+$/g, "");
      if (!slug) slug = "imported-home";
      while (existing.has(slug)) slug = `${slug}-2`;
      existing.add(slug);
      const page: Page = {
        id: randomUUID().slice(0, 8),
        slug,
        status: "draft",
        title: raw.title?.en ? raw.title : { en: slug, fr: slug },
        description: raw.description ?? { en: "", fr: "" },
        blocks: cleanBlocks((raw.blocks as unknown[]).slice(0, 60)),
        updatedAt: new Date().toISOString(),
      };
      await savePage(page);
      result.pages.push(slug || "(home)");
    }
  }

  if (Array.isArray(body.nav) && body.nav.length > 0 && body.applyNav) {
    const nav: NavItem[] = body.nav
      .filter((n: NavItem) => n?.label?.en)
      .slice(0, 10)
      .map((n: NavItem) => ({ id: n.id || randomUUID().slice(0, 8), label: n.label, href: String(n.href ?? "") }));
    if (nav.length) {
      await saveNav(nav);
      result.nav = true;
    }
  }

  if (body.contact && (body.contact.phone || body.contact.email)) {
    const settings = await getSettings();
    await saveSettings({
      ...settings,
      phone: body.contact.phone || settings.phone,
      email: body.contact.email || settings.email,
    });
    result.contact = true;
  }

  // Nav intentionally requires applyNav:true — replacing the live menu should
  // be an explicit choice, not a side effect of previewing a template.
  await logAudit({ action: "template_import", role: await getRole(), detail: `${result.pages.length} pages${result.theme ? " + theme" : ""}` });
  return NextResponse.json({ ok: true, imported: result, ...(result.theme ? { note: "The design is waiting in Appearance as a draft: review it there, then publish." } : {}) });
}
