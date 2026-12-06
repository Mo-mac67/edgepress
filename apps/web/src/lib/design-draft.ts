import "server-only";
import { atomicUpdate, readJsonDoc, writeJsonDoc } from "./storage";
import { getNav, getSettings, getTheme, saveNav, saveSettings, saveTheme } from "./cms-store";
import type { Localized, NavItem, SiteSettings, ThemeSettings } from "./cms-types";
import { CHROME_KEYS, type Chrome } from "./design-draft-types";
export { CHROME_KEYS, type Chrome };

/**
 * 3.7: the site's design as a draft. Appearance, the AI site builder and the mockup importer write here; the
 * site keeps its current design until the owner presses Publish design. The canvas previews the draft on any
 * real page (`?design=draft`). The design that was live before a publish is kept for one-click undo.
 */
export interface DesignDraft {
  theme?: ThemeSettings;
  nav?: NavItem[];
  brand?: { brandName?: string; footerTagline?: Localized; chrome?: Chrome };
  by?: string;
  at: string;
  /** Where the draft came from, shown in Appearance ("AI site builder", "Mockup", "Appearance"). */
  source?: string;
}
const DRAFT_KEY = "design-draft.json";
const PREVIOUS_KEY = "design-previous.json";

export async function getDesignDraft(): Promise<DesignDraft | null> {
  return readJsonDoc<DesignDraft | null>(DRAFT_KEY, null);
}

/** Merges into the draft (a theme from Appearance does not drop a menu the site builder drafted). */
export async function saveDesignDraft(part: Partial<Omit<DesignDraft, "at">>, by: string, source?: string): Promise<DesignDraft> {
  return atomicUpdate<DesignDraft | null, DesignDraft>(DRAFT_KEY, null, (cur) => {
    const next: DesignDraft = {
      ...(cur ?? {}),
      ...Object.fromEntries(Object.entries(part).filter(([, v]) => v !== undefined)),
      brand: part.brand ? { ...(cur?.brand ?? {}), ...part.brand } : cur?.brand,
      by,
      at: new Date().toISOString(),
      source: source ?? cur?.source,
    };
    return { next, result: next };
  });
}

export async function discardDesignDraft(): Promise<void> {
  await writeJsonDoc(DRAFT_KEY, null);
}
/** 4.1: puts back a draft exactly as it was (a template's Discard returns the owner's earlier draft). */
export async function restoreDesignDraft(draft: DesignDraft | null): Promise<void> {
  await writeJsonDoc(DRAFT_KEY, draft);
}

/** The draft as the site would look with it: what the canvas renders for `?design=draft`. */
export async function draftedDesign(): Promise<{ theme: ThemeSettings; nav: NavItem[]; brandName?: string; footerTagline?: Localized; chrome?: Chrome } | null> {
  const d = await getDesignDraft();
  if (!d) return null;
  const [theme, nav] = await Promise.all([d.theme ? d.theme : getTheme(), d.nav ? d.nav : getNav()]);
  // 3.8.3: the drafted header and footer (logo, button, footer columns, hours…) are previewed too.
  const chrome = d.brand?.chrome ? (Object.fromEntries(Object.entries(d.brand.chrome).filter(([, v]) => v !== undefined)) as Chrome) : undefined;
  return { theme, nav, brandName: d.brand?.brandName, footerTagline: d.brand?.footerTagline, chrome };
}

type Brand = { brandName?: string; footerTagline?: Localized; chrome?: Chrome };
/** What one Publish design changed: each part's value before and after, so Undo can tell later edits apart. */
interface PreviousDesign {
  theme?: { before: ThemeSettings; after: ThemeSettings };
  nav?: { before: NavItem[]; after: NavItem[] };
  brand?: { before: Brand; after: Brand };
  at: string;
}
/** The theme without its custom code (saved on its own, never part of a design draft or of undo). */
const look = (t: ThemeSettings) => JSON.stringify({ ...t, customBodyHtml: undefined, customBodyHtmlSig: undefined });
const chromeOf = (s: Partial<SiteSettings>): Chrome => Object.fromEntries(CHROME_KEYS.map((k) => [k, s[k]])) as Chrome;
const brandOf = (s: Partial<SiteSettings>): Brand => ({ brandName: s.brandName, footerTagline: s.footerTagline, chrome: chromeOf(s) });

/** Puts the draft live. Custom code and other theme fields the draft does not set are kept. 4.1: all or nothing:
 *  if one part cannot be saved, the parts already saved are put back and the draft stays. */
export async function publishDesignDraft(): Promise<boolean> {
  const d = await getDesignDraft();
  if (!d) return false;
  const [theme, nav, settings] = await Promise.all([getTheme(), getNav(), getSettings()]);
  const prev: PreviousDesign = { at: new Date().toISOString() };
  try {
    if (d.theme) {
      const next = { ...theme, ...d.theme, customBodyHtml: theme.customBodyHtml, customBodyHtmlSig: theme.customBodyHtmlSig };
      await saveTheme(next);
      prev.theme = { before: theme, after: next };
    }
    if (d.nav) {
      await saveNav(d.nav);
      prev.nav = { before: nav, after: d.nav };
    }
    if (d.brand) {
      const chrome = Object.fromEntries(Object.entries(d.brand.chrome ?? {}).filter(([k, v]) => (CHROME_KEYS as readonly string[]).includes(k) && v !== undefined));
      const next = { ...settings, ...(d.brand.brandName ? { brandName: d.brand.brandName } : {}), ...(d.brand.footerTagline ? { footerTagline: { ...settings.footerTagline, ...d.brand.footerTagline } } : {}), ...chrome };
      await saveSettings(next);
      prev.brand = { before: brandOf(settings), after: brandOf(next) };
    }
    await writeJsonDoc(PREVIOUS_KEY, prev);
  } catch (e) {
    if (prev.theme) await saveTheme(theme).catch(() => {});
    if (prev.nav) await saveNav(nav).catch(() => {});
    if (prev.brand) await saveSettings(settings).catch(() => {});
    throw e;
  }
  await discardDesignDraft();
  return true;
}

/**
 * Undo the last Publish design: what it changed comes back as it was. A part changed again since (the menu in
 * Menus, the brand name in Site info) keeps the newer value, and is listed in `kept`.
 */
export async function undoDesignPublish(): Promise<{ ok: boolean; kept: string[] }> {
  const prev = await readJsonDoc<PreviousDesign | null>(PREVIOUS_KEY, null);
  if (!prev) return { ok: false, kept: [] };
  const [theme, nav, settings] = await Promise.all([getTheme(), getNav(), getSettings()]);
  const kept: string[] = [];
  if (prev.theme?.before) {
    if (look(theme) === look(prev.theme.after)) await saveTheme({ ...prev.theme.before, customBodyHtml: theme.customBodyHtml, customBodyHtmlSig: theme.customBodyHtmlSig });
    else kept.push("theme");
  }
  if (prev.nav?.before) {
    if (JSON.stringify(nav) === JSON.stringify(prev.nav.after)) await saveNav(prev.nav.before);
    else kept.push("menu");
  }
  if (prev.brand?.before) {
    if (JSON.stringify(brandOf(settings)) === JSON.stringify(prev.brand.after)) await saveSettings({ ...settings, ...(prev.brand.before.chrome ?? {}), brandName: prev.brand.before.brandName ?? settings.brandName, footerTagline: prev.brand.before.footerTagline ?? settings.footerTagline });
    else kept.push("brand");
  }
  await writeJsonDoc(PREVIOUS_KEY, null);
  return { ok: true, kept };
}

export async function hasDesignUndo(): Promise<boolean> {
  return !!(await readJsonDoc<unknown>(PREVIOUS_KEY, null));
}
