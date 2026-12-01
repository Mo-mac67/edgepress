/**
 * 3.7 mockup → page: what the vision model is asked for, and how its answer becomes EdgePress content. The model
 * describes the mockup as sections of known block types (with their text, layout and colours); everything it
 * returns is checked here: unknown types and fields are dropped, text is put in the page's language, styles and
 * colours keep only allowed values, and images become empty slots to fill (a model cannot cut photos out of a
 * screenshot reliably). Pure functions: the route calls the model, tests call these with recorded answers.
 */
import { BLOCKS, FONT_PAIRS, RADII, type Block, type BlockType, type FieldDef, type FontPair, type ThemeRadius, type ThemeSettings } from "./types";
import { cleanBlocks } from "./block-clean";
import { NESTABLE } from "./block-tree";

/** Block types the model may use (the ones a mockup can show). */
export const MOCKUP_TYPES: BlockType[] = ["hero", "header", "richtext", "imageText", "cards", "stats", "steps", "gallery", "testimonials", "faq", "cta", "contactForm", "newsletter", "image", "video", "columns", "spacer"];

function fieldSpec(f: FieldDef): string {
  if (f.type === "list") return `${f.key}: list of {${(f.itemFields ?? []).map(fieldSpec).join(", ")}}`;
  if (f.type === "select") return `${f.key}: one of ${(f.options ?? []).map((o) => JSON.stringify(o.value)).join("|")}`;
  if (f.type === "toggle") return `${f.key}: true|false`;
  if (f.type === "image") return `${f.key}: "" (image slot)`;
  return `${f.key}: ${f.type === "richtext" ? "simple HTML (p, h3, ul, li, strong, a)" : "text"}`;
}

/** The instructions for the model: block catalogue, styles, design tokens and the answer format. */
export function mockupSystemPrompt(): string {
  const catalogue = MOCKUP_TYPES.map((t) => `- ${t} (${BLOCKS[t].label}): ${t === "columns" ? 'layout: "1-1"|"1-2"|"2-1"|"1-1-1"|"1-1-1-1", columns: list of {blocks: list of sections (only ' + [...NESTABLE].filter((x) => MOCKUP_TYPES.includes(x)).join(", ") + ")}" : BLOCKS[t].fields.map(fieldSpec).join("; ")}`).join("\n");
  return `You turn a website mockup (a screenshot or design image) into the content of a page builder.
Describe the page from top to bottom as sections. Use only these section types and fields:
${catalogue}

Each section may have "style" with: background "default"|"surface"|"sand"|"cream"|"brand"|"accent"|"dark"|"custom" (+ customBg "#rrggbb"), text "auto"|"light"|"dark", spaceTop/spaceBottom "none"|"s"|"m"|"l"|"xl", width "narrow"|"wide"|"full", align "start"|"center"|"end", and "mobile": {spaceTop, spaceBottom, align, hidden} when a phone mockup shows the section differently.
Side-by-side content is a "columns" section. Copy the visible text exactly. Leave image fields "" (they are filled later).
Also read the design: brand colour (dark main colour), accent colour (buttons, highlights), page background, text colour, fonts (pick the closest of ${Object.keys(FONT_PAIRS).join("|")}), corners (${Object.keys(RADII).join("|")}) and whether the top menu bar is light or dark.

Answer with JSON only, no prose:
{"design":{"brand":"#rrggbb","accent":"#rrggbb","bg":"#rrggbb","ink":"#rrggbb","fontPair":"...","radius":"...","headerStyle":"light|dark"},"menu":["..."],"sections":[{"type":"...","data":{...},"style":{...}}],"notes":["anything you could not see or had to guess"]}`;
}

export function mockupPrompt(opts: { locale: string; title: string; hasMobile: boolean }): string {
  return `The first image is the desktop design${opts.hasMobile ? "; the second image is the same page on a phone" : ""}. The page is "${opts.title}". Write all text in the language shown in the mockup (the site's language code is "${opts.locale}").`;
}

export function sectionPrompt(opts: { locale: string; index: number; outline: string[]; current?: unknown }): string {
  return `Rebuild only section ${opts.index + 1} (counting from the top) of this mockup. The page currently has these sections in order: ${opts.outline.join(", ")}.${opts.current ? ` The section now holds: ${JSON.stringify(opts.current).slice(0, 2000)}.` : ""} Answer with JSON only: {"sections":[ one section ]}. Text in "${opts.locale}".`;
}

export function htmlPrompt(opts: { locale: string; title: string; hasMobile: boolean }): string {
  return `Recreate this design as one complete, responsive HTML document${opts.hasMobile ? " (the second image shows the phone layout: use a media query for screens under 768px)" : ""}. Rules: a single <!doctype html> document with all CSS in one <style> tag; no JavaScript, no external files except Google Fonts if needed; images as neutral grey boxes (div with background #e5e7eb and the right size) since the photos are added later; copy the visible text exactly, in the mockup's language (site language code "${opts.locale}"); semantic HTML (header, nav, main, section, footer). Page title: "${opts.title}". Answer with the HTML only.`;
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

function fieldValue(f: FieldDef, v: unknown, locale: string): unknown {
  if (f.type === "list") {
    const items = Array.isArray(v) ? v.slice(0, 24) : [];
    return items.map((item) => {
      const o = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
      return Object.fromEntries((f.itemFields ?? []).map((sf) => [sf.key, fieldValue(sf, o[sf.key], locale)]));
    });
  }
  if (f.localized) return localized(v, locale);
  if (f.type === "image") return "";
  if (f.type === "toggle") return v === true;
  if (f.type === "select") return (f.options ?? []).some((o) => o.value === v) ? v : f.options?.[0]?.value ?? "";
  if (f.type === "url") return typeof v === "string" && /^(https?:\/\/|\/|#|mailto:|tel:)/.test(v) ? v.slice(0, 500) : "";
  return typeof v === "string" ? v.slice(0, 2000) : "";
}

function toBlock(raw: unknown, locale: string, depth = 0): Block | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const type = r.type as BlockType;
  if (!MOCKUP_TYPES.includes(type) || (depth > 0 && (type === "columns" || !NESTABLE.has(type)))) return null;
  const given = (r.data && typeof r.data === "object" ? r.data : {}) as Record<string, unknown>;
  const data: Record<string, unknown> = { ...BLOCKS[type].defaults() };
  for (const f of BLOCKS[type].fields) data[f.key] = given[f.key] === undefined ? (f.localized ? localized("", locale) : data[f.key]) : fieldValue(f, given[f.key], locale);
  if (type === "columns") {
    const cols = Array.isArray(given.columns) ? given.columns.slice(0, 4) : [];
    data.columns = cols.map((c) => ({ blocks: (Array.isArray((c as { blocks?: unknown })?.blocks) ? (c as { blocks: unknown[] }).blocks : []).map((x) => toBlock(x, locale, 1)).filter(Boolean) }));
    if (!(data.columns as unknown[]).length) return null;
    data.layout = ["1-1", "1-1", "1-1", "1-1-1", "1-1-1-1"][(data.columns as unknown[]).length] ?? "1-1";
    if (["1-2", "2-1"].includes(String(given.layout)) && (data.columns as unknown[]).length === 2) data.layout = given.layout;
  }
  return { id: newId(), type, data, ...(r.style ? { style: r.style as Block["style"] } : {}) };
}

export type MockupAnswer = { blocks: Block[]; design: unknown; menu: string[]; notes: string[] };

/** The model's JSON answer as clean blocks (cleanBlocks also checks styles and ids). */
export function mockupBlocks(answer: unknown, locale: string): MockupAnswer {
  const a = (answer && typeof answer === "object" ? answer : {}) as Record<string, unknown>;
  const sections = Array.isArray(a.sections) ? a.sections.slice(0, 40) : [];
  const blocks = cleanBlocks(sections.map((s) => toBlock(s, locale)).filter(Boolean));
  const notes = (Array.isArray(a.notes) ? a.notes : []).map((n) => String(n).slice(0, 300)).slice(0, 20);
  const images = blocks.reduce((n, b) => n + JSON.stringify(b.data).split('"image":""').length - 1, 0);
  if (images) notes.push(`${images} image slot(s) to fill: the photos in a mockup cannot be cut out reliably, so choose them in the editor.`);
  return { blocks, design: a.design, menu: (Array.isArray(a.menu) ? a.menu : []).map((m) => String(m).slice(0, 60)).filter(Boolean).slice(0, 12), notes };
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
