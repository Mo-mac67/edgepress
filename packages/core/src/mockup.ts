/**
 * 3.7 mockup → page: what the vision model is asked for, and how its answer becomes EdgePress content. The model
 * describes the mockup as sections of known block types (with their text, layout and colours); everything it
 * returns is checked here: unknown types and fields are dropped, text is put in the page's language, styles and
 * colours keep only allowed values. 3.8.3: the model also says where each photo (and the logo) sits in the image;
 * the browser cuts those boxes out of the mockup into Media and the route fills the slots. It also reads the
 * header and footer, the page's title and the services of a booking area. Pure functions: the route calls the
 * model, tests call these with recorded answers.
 */
import { BLOCKS, FONT_PAIRS, RADII, type Block, type BlockType, type FieldDef, type FontPair, type Localized, type SiteSettings, type ThemeRadius, type ThemeSettings } from "./types";
import { cleanBlocks } from "./block-clean";
import { COLUMN_LAYOUTS, NESTABLE, findBlock, layoutCount } from "./block-tree";

/** Block types the model may use (the ones a mockup can show). */
export const MOCKUP_TYPES: BlockType[] = ["hero", "header", "richtext", "imageText", "cards", "stats", "steps", "gallery", "testimonials", "faq", "cta", "contactForm", "newsletter", "image", "video", "columns", "spacer",
  "buttons", "pricing", "team", "logos", "tabs", "iconList", "social", "map", "booking"];

function fieldSpec(f: FieldDef): string {
  if (f.type === "list") return `${f.key}: list of {${(f.itemFields ?? []).map(fieldSpec).join(", ")}}`;
  if (f.type === "select") return `${f.key}: one of ${(f.options ?? []).map((o) => JSON.stringify(o.value)).join("|")}`;
  if (f.type === "toggle") return `${f.key}: true|false`;
  if (f.type === "image") return `${f.key}: image slot`;
  return `${f.key}: ${f.type === "richtext" ? "simple HTML (p, h3, ul, li, strong, a)" : "text"}`;
}

/** The instructions for the model: block catalogue, styles, design tokens and the answer format. */
export function mockupSystemPrompt(): string {
  const catalogue = MOCKUP_TYPES.map((t) => `- ${t} (${BLOCKS[t].label}): ${t === "columns" ? `layout: ${COLUMN_LAYOUTS.map((l) => JSON.stringify(l)).join("|")} (one number per column: its relative width), columns: list of {blocks: list of sections (only ` + [...NESTABLE].filter((x) => MOCKUP_TYPES.includes(x)).join(", ") + ")}" : BLOCKS[t].fields.map(fieldSpec).join("; ")}`).join("\n");
  return `You turn a website mockup (a screenshot or design image) into the content of a page builder.
Describe the WHOLE page from top to bottom as sections: every section you see, with all of its text and every item (each card, step, price, photo), in order. Do not summarise, shorten or merge sections. Use only these section types and fields:
${catalogue}

Each section may have "style" with: background "default"|"surface"|"sand"|"cream"|"brand"|"accent"|"dark"|"custom" (+ customBg "#rrggbb"), text "auto"|"light"|"dark", spaceTop/spaceBottom "none"|"s"|"m"|"l"|"xl", width "narrow"|"wide"|"full", align "start"|"center"|"end", and "mobile": {spaceTop, spaceBottom, align, hidden} when a phone mockup shows the section differently.
Side-by-side content is a "columns" section. Copy the visible text exactly.
An appointment or booking area (choose a service, a date, a time, your details, a booking summary) is ONE "booking" section, never steps or cards: EdgePress shows its own live booking form there. Put its heading in title and subtitle, and list the services it shows in "services".
Small icons in a row, each with a short title and a line of text, are "iconList" or "cards"; use "cta" only for a call to action with a button.
Image slots: for each photo, give where it is in the FIRST image as {"box":[x,y,w,h]}: left, top, width and height as fractions (0 to 1) of that image's width and height, covering the photo only (no text, buttons or page background around it). Use "" when the mockup has no photo there.
The header (logo, menu, button) and the footer are the site's own header and footer, not sections: describe them in "site". The logo's box is in the same form.
Also read the design: brand colour (dark main colour), accent colour (buttons, highlights), page background, text colour, fonts (pick the closest of ${Object.keys(FONT_PAIRS).join("|")}), corners (${Object.keys(RADII).join("|")}) and whether the top menu bar is light or dark.

Answer with JSON only, no prose:
{"pageTitle":"the page's main heading","design":{"brand":"#rrggbb","accent":"#rrggbb","bg":"#rrggbb","ink":"#rrggbb","fontPair":"...","radius":"...","headerStyle":"light|dark"},"site":{"brandName":"...","logoBox":[x,y,w,h],"menu":["..."],"headerButton":"...","headerLayout":"inline|centered|drawer","topBar":"text above the header, or empty","footer":{"style":"dark|light","columns":[{"title":"...","links":["..."]}],"address":"...","phone":"...","email":"...","hours":"...","social":["instagram","facebook",...]}},"sections":[{"type":"...","data":{...},"style":{...}}],"services":[{"name":"...","price":"...","duration":"..."}],"notes":["anything you could not see or had to guess"]}`;
}

export function mockupPrompt(opts: { locale: string; title: string; hasMobile: boolean }): string {
  return `The first image is the desktop design${opts.hasMobile ? "; the second image is the same page on a phone" : ""}.${opts.title ? ` The page is "${opts.title}".` : ""} Write all text in the language shown in the mockup (the site's language code is "${opts.locale}").`;
}

export function sectionPrompt(opts: { locale: string; index: number; outline: string[]; current?: unknown }): string {
  return `Rebuild only section ${opts.index + 1} (counting from the top) of this mockup. The page currently has these sections in order: ${opts.outline.join(", ")}.${opts.current ? ` The section now holds: ${JSON.stringify(opts.current).slice(0, 2000)}.` : ""} Answer with JSON only: {"sections":[ one section ]}. Text in "${opts.locale}".`;
}

export function htmlPrompt(opts: { locale: string; title: string; hasMobile: boolean }): string {
  return `Recreate this design as one complete, responsive HTML document${opts.hasMobile ? " (the second image shows the phone layout: use a media query for screens under 768px)" : ""}. Rules: a single <!doctype html> document with all CSS in one <style> tag; no JavaScript, no external files except Google Fonts if needed; images as neutral grey boxes (div with background #e5e7eb and the right size) since the photos are added later; copy the visible text exactly, in the mockup's language (site language code "${opts.locale}"); semantic HTML (header, nav, main, section, footer). ${opts.title ? `Page title: "${opts.title}".` : "Put the page's main heading in <title>."} Answer with the HTML only.`;
}

const hex = (v: unknown): string | undefined => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim().toLowerCase() : undefined);
function mix(a: string, b: string, t: number): string {
  let out = "#";
  for (let i = 1; i < 7; i += 2) out += Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, "0");
  return out;
}

/** The design the model read, as a full theme (missing values keep the current theme's). */
export function mockupTheme(design: unknown, base: ThemeSettings): ThemeSettings {
  const d = (design && typeof design === "object" ? design : {}) as Record<string, unknown>;
  const brand = hex(d.brand) ?? base.colors.brand;
  const accent = hex(d.accent) ?? base.colors.accent;
  const bg = hex(d.bg) ?? base.colors.bg ?? "#ffffff";
  const ink = hex(d.ink) ?? base.colors.ink;
  return {
    ...base,
    preset: "mockup",
    colors: {
      ...base.colors,
      brand, brandDark: mix(brand, "#000000", 0.3), brandSoft: mix(brand, "#ffffff", 0.88),
      accent, accentDark: mix(accent, "#000000", 0.25), accentSoft: mix(accent, "#ffffff", 0.85),
      bg, surface: bg, heading: brand, ink, inkSoft: mix(ink, bg, 0.4),
    },
    fontPair: (Object.keys(FONT_PAIRS).includes(String(d.fontPair)) ? d.fontPair : base.fontPair) as FontPair,
    radius: (Object.keys(RADII).includes(String(d.radius)) ? d.radius : base.radius) as ThemeRadius,
    headerStyle: d.headerStyle === "light" ? "light" : d.headerStyle === "dark" ? "dark" : base.headerStyle,
  };
}

const newId = () => Math.random().toString(36).slice(2, 10);
const localized = (v: unknown, locale: string) => ({ en: "", fr: "", [locale]: typeof v === "string" ? v.slice(0, 4000) : "" });

/** Where a photo sits in the mockup: [left, top, width, height] as fractions of the image. */
export type MockupBox = [number, number, number, number];
/** An image field to fill with a photo cut from the mockup: the block, the path inside its data, and the box. */
export type MockupSlot = { blockId: string; path: (string | number)[]; box: MockupBox };

/** A box from the model ([x,y,w,h] or {box:[…]}, fractions or percentages), or null when it is not usable. */
export function mockupBox(v: unknown): MockupBox | null {
  const raw = Array.isArray(v) ? v : v && typeof v === "object" && Array.isArray((v as { box?: unknown }).box) ? (v as { box: unknown[] }).box : null;
  if (!raw || raw.length !== 4) return null;
  let n = raw.map((x) => (typeof x === "string" ? parseFloat(x) : x)) as number[];
  if (!n.every((x) => typeof x === "number" && Number.isFinite(x) && x >= 0)) return null;
  if (n.some((x) => x > 1)) { if (n.some((x) => x > 100)) return null; n = n.map((x) => x / 100); } // percentages
  const [x, y] = n;
  const w = Math.min(n[2], 1 - x), h = Math.min(n[3], 1 - y);
  if (x >= 1 || y >= 1 || w < 0.02 || h < 0.005) return null;
  return [x, y, w, h].map((k) => Math.round(k * 10000) / 10000) as MockupBox;
}

type Sink = (path: (string | number)[], box: MockupBox) => void;
function fieldValue(f: FieldDef, v: unknown, locale: string, at: (string | number)[] = [], sink?: Sink): unknown {
  if (f.type === "list") {
    const items = Array.isArray(v) ? v.slice(0, 24) : [];
    return items.map((item, i) => {
      const o = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
      return Object.fromEntries((f.itemFields ?? []).map((sf) => [sf.key, fieldValue(sf, o[sf.key], locale, [...at, i, sf.key], sink)]));
    });
  }
  if (f.localized) return localized(v, locale);
  if (f.type === "image") {
    const box = mockupBox(v);
    if (box && sink) sink(at, box);
    return "";
  }
  if (f.type === "toggle") return v === true;
  if (f.type === "select") return (f.options ?? []).some((o) => o.value === v) ? v : f.options?.[0]?.value ?? "";
  if (f.type === "url") return typeof v === "string" && /^(https?:\/\/|\/|#|mailto:|tel:)/.test(v) ? v.slice(0, 500) : "";
  return typeof v === "string" ? v.slice(0, 2000) : "";
}

function toBlock(raw: unknown, locale: string, depth = 0, slots?: MockupSlot[]): Block | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const type = r.type as BlockType;
  if (!MOCKUP_TYPES.includes(type) || (depth > 0 && (type === "columns" || !NESTABLE.has(type)))) return null;
  const id = newId();
  const sink: Sink | undefined = slots && ((path, box) => slots.push({ blockId: id, path, box }));
  const given = (r.data && typeof r.data === "object" ? r.data : {}) as Record<string, unknown>;
  const data: Record<string, unknown> = { ...BLOCKS[type].defaults() };
  for (const f of BLOCKS[type].fields) data[f.key] = given[f.key] === undefined ? (f.localized ? localized("", locale) : data[f.key]) : fieldValue(f, given[f.key], locale, [f.key], sink);
  if (type === "columns") {
    const cols = Array.isArray(given.columns) ? given.columns.slice(0, 4) : [];
    data.columns = cols.map((c) => ({ blocks: (Array.isArray((c as { blocks?: unknown })?.blocks) ? (c as { blocks: unknown[] }).blocks : []).map((x) => toBlock(x, locale, 1, slots)).filter(Boolean) }));
    if (!(data.columns as unknown[]).length) return null;
    data.layout = ["1-1", "1-1", "1-1", "1-1-1", "1-1-1-1"][(data.columns as unknown[]).length] ?? "1-1";
    if ((COLUMN_LAYOUTS as readonly string[]).includes(String(given.layout)) && layoutCount(String(given.layout)) === (data.columns as unknown[]).length) data.layout = given.layout;
  }
  return { id, type, data, ...(r.style ? { style: r.style as Block["style"] } : {}) };
}

/** The header and footer the model read: settings for the design draft, plus the logo's box. */
export type MockupSite = {
  brandName?: string;
  menu: string[];
  logoBox?: MockupBox;
  headerButton?: string;
  chrome: Partial<Pick<SiteSettings, "headerLayout" | "headerMode" | "headerCta" | "headerTagline" | "topBar" | "footerStyle" | "phone" | "email" | "address" | "hours">>;
  /** Footer columns as labels only: the route links them to pages that exist. */
  footerColumns: { title: string; links: string[] }[];
  /** Social networks shown as icons (their addresses are not in the image). */
  social: string[];
};

const str = (v: unknown, max = 200) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const loc = (v: string, locale: string): Localized => ({ en: "", fr: "", [locale]: v }) as Localized;
const NETWORKS = ["facebook", "instagram", "linkedin", "youtube", "x", "tiktok", "whatsapp", "telegram", "pinterest"];

export function mockupSite(raw: unknown, locale: string, legacyMenu: unknown = []): MockupSite {
  const s = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const f = (s.footer && typeof s.footer === "object" ? s.footer : {}) as Record<string, unknown>;
  const list = (v: unknown, max: number) => (Array.isArray(v) ? v : []).map((m) => str(m, 60)).filter(Boolean).slice(0, max);
  const menu = list(Array.isArray(s.menu) ? s.menu : legacyMenu, 12);
  const button = str(s.headerButton, 40);
  const top = str(s.topBar, 160);
  const chrome: MockupSite["chrome"] = {
    headerLayout: s.headerLayout === "centered" || s.headerLayout === "drawer" ? s.headerLayout : "inline",
    headerMode: "solid",
    headerTagline: loc("", locale), // no "Powered by EdgePress" next to the mockup's logo
    headerCta: button ? { label: loc(button, locale) } : { hidden: true },
    ...(top ? { topBar: { enabled: true, text: loc(top, locale), contact: false, social: false } } : {}),
    footerStyle: f.style === "light" ? "light" : "dark",
  };
  for (const k of ["phone", "email", "address", "hours"] as const) { const v = str(f[k]); if (v) chrome[k] = v; }
  const footerColumns = (Array.isArray(f.columns) ? f.columns : []).slice(0, 4).map((c) => {
    const o = (c && typeof c === "object" ? c : {}) as Record<string, unknown>;
    return { title: str(o.title, 60), links: list(o.links, 12) };
  }).filter((c) => c.title || c.links.length);
  const social = list(f.social, 9).map((n) => n.toLowerCase().replace(/^twitter$/, "x")).filter((n) => NETWORKS.includes(n));
  const logoBox = mockupBox(s.logoBox) ?? undefined;
  return { ...(str(s.brandName, 60) ? { brandName: str(s.brandName, 60) } : {}), menu, ...(logoBox ? { logoBox } : {}), ...(button ? { headerButton: button } : {}), chrome, footerColumns, social: [...new Set(social)] };
}

export type MockupAnswer = { blocks: Block[]; design: unknown; menu: string[]; notes: string[]; slots: MockupSlot[]; site: MockupSite; pageTitle: string; services: string[] };

/** The model's JSON answer as clean blocks (cleanBlocks also checks styles and ids). */
export function mockupBlocks(answer: unknown, locale: string): MockupAnswer {
  const a = (answer && typeof answer === "object" ? answer : {}) as Record<string, unknown>;
  const sections = Array.isArray(a.sections) ? a.sections.slice(0, 40) : [];
  const found: MockupSlot[] = [];
  const blocks = cleanBlocks(sections.map((s) => toBlock(s, locale, 0, found)).filter(Boolean));
  // Only slots whose block survived cleaning (and still has that empty image field) are kept.
  const slots = found.filter((sl) => { const at = findBlock(blocks, sl.blockId); return !!at && valueAt(at.block.data, sl.path) === ""; });
  const notes = (Array.isArray(a.notes) ? a.notes : []).map((n) => String(n).slice(0, 300)).slice(0, 20);
  const images = blocks.reduce((n, b) => n + JSON.stringify(b.data).split('"image":""').length - 1, 0) - slots.length;
  if (images > 0) notes.push(`${images} image slot(s) without a photo in the mockup: choose them in the editor.`);
  const services = (Array.isArray(a.services) ? a.services : []).slice(0, 20).map((x) => {
    const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
    const extra = [str(o.price, 30), str(o.duration, 30)].filter(Boolean).join(", ");
    return str(o.name, 80) + (extra ? ` (${extra})` : "");
  }).filter((x) => x && !x.startsWith(" ("));
  if (services.length && blocks.some((b) => b.type === "booking")) notes.push(`Services shown in the mockup: ${services.join("; ")}. Add them in Appointments so the booking form offers them.`);
  const site = mockupSite(a.site, locale, a.menu);
  return { blocks, design: a.design, menu: site.menu, notes, slots, site, pageTitle: str(a.pageTitle, 120), services };
}

function valueAt(data: unknown, path: (string | number)[]): unknown {
  let cur: unknown = data;
  for (const k of path) { if (!cur || typeof cur !== "object") return undefined; cur = (cur as Record<string | number, unknown>)[k]; }
  return cur;
}

/** True when `path` inside a block of this type ends at an image field (top level or in a list). */
function isImagePath(type: BlockType, path: (string | number)[]): boolean {
  const def = BLOCKS[type];
  if (!def) return false;
  if (path.length === 1) return def.fields.some((f) => f.key === path[0] && f.type === "image");
  if (path.length === 3 && typeof path[1] === "number") {
    const list = def.fields.find((f) => f.key === path[0] && f.type === "list");
    return !!list?.itemFields?.some((f) => f.key === path[2] && f.type === "image");
  }
  return false;
}

/**
 * Puts photos cut from the mockup into their image slots. Only empty image fields are filled (a photo the owner
 * already chose is kept); unknown blocks, wrong paths and addresses other than this site's media are ignored.
 */
export function fillImageSlots(blocks: Block[], fills: { blockId: string; path: (string | number)[]; url: string }[]): { blocks: Block[]; filled: number } {
  const next = structuredClone(blocks);
  let filled = 0;
  for (const fill of fills.slice(0, 80)) {
    if (typeof fill?.url !== "string" || !/^\/api\/media\/[A-Za-z0-9._-]{1,80}$/.test(fill.url)) continue;
    if (!Array.isArray(fill.path) || !fill.path.every((k) => typeof k === "string" || (typeof k === "number" && Number.isInteger(k) && k >= 0))) continue;
    const at = findBlock(next, String(fill.blockId ?? ""));
    if (!at || !isImagePath(at.block.type, fill.path) || valueAt(at.block.data, fill.path) !== "") continue;
    const parent = valueAt(at.block.data, fill.path.slice(0, -1)) as Record<string | number, unknown>;
    parent[fill.path[fill.path.length - 1]] = fill.url;
    filled++;
  }
  return { blocks: next, filled };
}

/** An HTML answer (exact copy mode): the document only, no scripts. */
export function mockupHtml(raw: string): string {
  let html = raw.trim().replace(/^```(?:html)?\s*/i, "").replace(/```\s*$/, "").trim();
  const start = html.search(/<!doctype html|<html[\s>]/i);
  if (start > 0) html = html.slice(start);
  // The page renders isolated with scripts off anyway; removing them keeps the stored source honest.
  html = html.replace(/<script\b[\s\S]*?<\/script>/gi, "").replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, "");
  if (!/<html[\s>]|<!doctype/i.test(html)) throw new Error("The AI did not return an HTML page");
  return html.slice(0, 900_000);
}
