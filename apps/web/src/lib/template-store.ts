import "server-only";
import { getNav, getPages, getSettings, getTheme, saveNav, savePage, saveSettings, saveTheme } from "./cms-store";
import type { NavItem, Page, SiteSettings, ThemeSettings } from "./cms-types";
import { getSections, importSections } from "./section-library";
import { syncedRefs, type LibrarySection } from "@edgepress/core/sections";

/**
 * Site templates ("starter kits"): export a site's DESIGN + STRUCTURE (theme,
 * nav, pages, brand-level settings) as a portable JSON, then apply it to a fresh
 * site to spin up a new client project fast. Deliberately carries NO
 * business-specific contact info, no leads, no users/secrets — the new site
 * fills those in. Pages keep their ids so re-applying a template is idempotent.
 */
export interface SiteTemplate {
  edgepressTemplate: 1;
  name?: string;
  createdAt: string;
  theme: ThemeSettings;
  nav: NavItem[];
  settings: Partial<SiteSettings>;
  pages: Page[];
  /** 4.0: the library sections the pages use synced (their published version). */
  sections?: LibrarySection[];
}

/** The ONLY settings a template carries (design-level). Contact details, social accounts, custom code and its
 *  signature, verification tokens and anything added later stay on the site unless listed here on purpose. */
const TEMPLATE_SETTINGS: (keyof SiteSettings)[] = ["brandName", "headerTagline", "footerTagline", "commentsEnabled", "forumEnabled"];

export async function exportTemplate(name?: string): Promise<SiteTemplate> {
  const [theme, nav, settings, pages] = await Promise.all([getTheme(), getNav(), getSettings(), getPages()]);
  const templateSettings: Partial<SiteSettings> = {};
  for (const f of TEMPLATE_SETTINGS) if (settings[f] !== undefined) (templateSettings as Record<string, unknown>)[f] = settings[f];
  return {
    edgepressTemplate: 1,
    name: name?.slice(0, 80),
    createdAt: new Date().toISOString(),
    theme,
    nav,
    settings: templateSettings,
    // Pages travel as drafts, without private-file references.
    pages: pages.filter((p) => !p.trashed).map((p) => JSON.parse(JSON.stringify({ ...p, status: "draft", publishAt: undefined }).replace(/\/api\/media\/form-uploads\/[^"]+/g, ""))),
    sections: await usedSections(pages.filter((p) => !p.trashed)),
  };
}

/** The library sections that pages use synced (published version only: a template carries no working copies). */
async function usedSections(pages: Page[]): Promise<LibrarySection[]> {
  const refs = new Set(pages.flatMap((p) => syncedRefs(p.blocks ?? [])));
  if (!refs.size) return [];
  return (await getSections()).filter((s) => refs.has(s.id)).map((s) => ({ id: s.id, name: s.name, blocks: s.blocks, createdAt: s.createdAt, updatedAt: s.updatedAt }));
}

export async function importTemplate(input: unknown): Promise<{ pages: number }> {
  const t = input as SiteTemplate | null;
  if (!t || t.edgepressTemplate !== 1) throw new Error("Not an EdgePress template file");
  if (t.theme) await saveTheme(t.theme);
  if (Array.isArray(t.nav)) await saveNav(t.nav);
  if (t.settings && typeof t.settings === "object") {
    const current = await getSettings();
    // Only the design-level allowlist is taken from a template file: a template can never set custom code,
    // contact details, social accounts or anything else on this site.
    const incoming: Partial<SiteSettings> = {};
    for (const f of TEMPLATE_SETTINGS) { const v = (t.settings as Record<string, unknown>)[f]; if (v !== undefined) (incoming as Record<string, unknown>)[f] = v; }
    await saveSettings({ ...current, ...incoming });
  }
  // Synced sections first, so the pages that use them show them at once.
  await importSections(t.sections);
  let n = 0;
  for (const p of Array.isArray(t.pages) ? t.pages : []) {
    // Imported pages always arrive as drafts; nothing goes public until the owner publishes it.
    if (p && typeof p === "object" && typeof p.slug === "string") { await savePage({ ...p, status: "draft", publishAt: undefined }); n++; }
  }
  return { pages: n };
}
