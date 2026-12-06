import "server-only";
import { randomUUID } from "node:crypto";
import { addMedia, deletePage, getPages, getSettings, restoreRevision, savePage, savePageChecked, savePages, snapshotRevision } from "./cms-store";
import { discardDesignDraft, getDesignDraft, publishDesignDraft, restoreDesignDraft, saveDesignDraft, type DesignDraft } from "./design-draft";
import { deleteJsonDoc, readJsonDoc, writeJsonDoc } from "./storage";
import { withStaged } from "./publishing";
import { putMedia } from "./media-r2";
import { stagesEdits, type Block, type Localized, type Page } from "./cms-types";
import { siteTemplate, templateNav, type SiteTemplateDef, type SiteTemplateId, type TemplatePage } from "./site-templates";
import type { Chrome } from "./design-draft-types";

/**
 * 4.0: installing a built-in site template. Nothing visitors see changes until the owner publishes:
 *  - the template's look (theme, header and footer, menu) becomes the design draft (Appearance shows it);
 *  - each page goes to its address: a new draft page, or, where a live page already has that address, the live
 *    page's working copy (visitors keep the current page until Publish); a draft already there is replaced after
 *    its content is kept in its version history.
 * What was done is remembered (site-template-pending.json) so Publish puts everything live at once and Discard
 * undoes it exactly: new pages to the Trash, working copies and replaced drafts back as they were.
 * 4.1: Discard also brings back the design draft the owner had before (Appearance), instead of dropping it; and
 * Publish is all or nothing: if a page or the design cannot be saved, what was already published is put back
 * and the template stays ready to publish again.
 */
export const PENDING_KEY = "site-template-pending.json";
type PageMark = { id: string; slug: string; kind: "new" | "staged" | "replaced"; prevStaged?: Page["staged"] | null; prevRev?: string };
export interface PendingTemplate { id: SiteTemplateId; name: string; at: string; by: string; pages: PageMark[]; prevDesign?: DesignDraft | null }

export const pendingTemplate = () => readJsonDoc<PendingTemplate | null>(PENDING_KEY, null);

/** "{brand}" in every text of a template page becomes the site's name. */
function branded<T>(value: T, brand: string): T {
  const enc = JSON.stringify(brand).slice(1, -1);
  return JSON.parse(JSON.stringify(value).replaceAll("{brand}", enc)) as T;
}

/** The template's pages with the site's name in them (also used by the preview). */
export function brandedPages(t: SiteTemplateDef, brand: string): TemplatePage[] {
  return branded(t.pages(), brand);
}

/** The template's header and footer: parts it does not use are switched off, so the site looks as designed. */
export function templateChrome(t: SiteTemplateDef): Chrome {
  return { topBar: { enabled: false }, footerColumns: [], headerTagline: { en: "", fr: "" } as Localized, ...t.chrome };
}

const L = (en: string): Localized => ({ en, fr: en });

export async function installTemplate(id: string, opts: { brandName?: string; by: string }): Promise<{ pages: number; homeId: string | null; name: string }> {
  const t = siteTemplate(id);
  if (!t) throw new Error("Unknown template");
  if (await pendingTemplate()) await discardTemplate();
  const prevDesign = await getDesignDraft();
  const settings = await getSettings();
  const wanted = String(opts.brandName ?? "").trim().slice(0, 80);
  const brand = wanted || settings.brandName || t.name;
  // Kept first, so a stop half way can still be discarded back to the owner's draft.
  await writeJsonDoc(PENDING_KEY, { id: t.id, name: t.name, at: new Date().toISOString(), by: opts.by, pages: [], prevDesign: prevDesign ?? null } satisfies PendingTemplate);
  await saveDesignDraft({
    theme: t.theme,
    nav: templateNav(t),
    brand: { ...(wanted && wanted !== settings.brandName ? { brandName: wanted } : {}), chrome: templateChrome(t) },
  }, opts.by, `Template: ${t.name}`);

  const existing = await getPages();
  const now = new Date().toISOString();
  const marks: PageMark[] = [];
  const out: Page[] = [];
  for (const tp of brandedPages(t, brand)) {
    const content = { title: L(tp.title), description: L(tp.description), blocks: tp.blocks, mode: "blocks" as const };
    const base = existing.find((x) => x.slug === tp.slug && !x.trashed);
    if (base && stagesEdits(base, false)) {
      // Live (or scheduled): the template becomes its working copy.
      marks.push({ id: base.id, slug: tp.slug, kind: "staged", prevStaged: base.staged ?? null });
      out.push({ ...base, staged: { ...(base.staged ?? {}), ...content }, stagedBy: opts.by, stagedAt: now });
    } else if (base) {
      const prevRev = await snapshotRevision(base.id);
      marks.push({ id: base.id, slug: tp.slug, kind: "replaced", prevRev });
      out.push({ ...base, ...content, status: "draft", publishAt: undefined, staged: undefined });
    } else {
      const page: Page = { id: randomUUID().slice(0, 8), slug: tp.slug, status: "draft", ...content, updatedAt: now };
      marks.push({ id: page.id, slug: tp.slug, kind: "new" });
      out.push(page);
    }
  }
  await savePages(out);
  await writeJsonDoc(PENDING_KEY, { id: t.id, name: t.name, at: now, by: opts.by, pages: marks, prevDesign: prevDesign ?? null } satisfies PendingTemplate);
  return { pages: out.length, homeId: marks.find((m) => m.slug === "")?.id ?? null, name: t.name };
}

/** Publish: the design and every page of the template go live together (each page keeps a version to roll back to). */
export async function publishTemplate(): Promise<{ published: number; design: boolean } | null> {
  const p = await pendingTemplate();
  if (!p) return null;
  const pages = await getPages();
  const done: Page[] = [];
  let design = false;
  try {
    for (const m of p.pages) {
      const page = pages.find((x) => x.id === m.id && !x.trashed);
      if (!page) continue;
      const before = await snapshotRevision(page.id);
      done.push(page);
      await savePage({ ...withStaged(page), status: "published", publishAt: undefined, staged: undefined, stagedBy: undefined, stagedAt: undefined, review: undefined, lastPublishRevision: before });
    }
    // The design last: it puts itself back if one of its parts fails (publishDesignDraft).
    design = await publishDesignDraft();
  } catch (e) {
    // Pages already published go back exactly as they were (working copies and drafts included).
    for (const page of done.reverse()) await savePage(page).catch(() => {});
    throw e;
  }
  await deleteJsonDoc(PENDING_KEY);
  return { published: done.length, design };
}

/** Discard: everything the install did is undone; the design draft is dropped. */
export async function discardTemplate(): Promise<boolean> {
  const p = await pendingTemplate();
  if (!p) return false;
  const pages = await getPages();
  for (const m of p.pages) {
    const page = pages.find((x) => x.id === m.id);
    if (!page) continue;
    if (m.kind === "new") await deletePage(m.id);
    else if (m.kind === "staged") await savePage({ ...page, staged: m.prevStaged ?? undefined, ...(m.prevStaged ? {} : { stagedBy: undefined, stagedAt: undefined }) });
    else if (m.prevRev) await restoreRevision(m.id, m.prevRev);
  }
  const draft = await getDesignDraft();
  // 4.1: the owner's earlier design draft comes back (4.0 dropped it). Installs from 4.0 kept no copy: dropped.
  if ("prevDesign" in p) await restoreDesignDraft(p.prevDesign ?? null);
  else if (draft?.source?.startsWith("Template:") || (draft && draft.at >= p.at)) await discardDesignDraft();
  await deleteJsonDoc(PENDING_KEY);
  return true;
}

// ─── Photos ─────────────────────────────────────────────

/** A picture of an installed template page that still shows the template's artwork, and what to make instead. */
export type PhotoSlot = { pageId: string; blockId: string; path: (string | number)[]; prompt: string };
const text = (v: unknown) => (v && typeof v === "object" ? String((v as Localized).en ?? "") : "");
const isArt = (v: unknown) => typeof v === "string" && v.startsWith("/site-templates/");

/** Pictures of places and work only: never people (team photos stay the owner's to add). */
export function photoSlotsOf(page: Page, business: string): PhotoSlot[] {
  const out: PhotoSlot[] = [];
  const style = "professional photograph, natural light, realistic, no text, no logos, no watermark";
  for (const b of withStaged(page).blocks ?? []) {
    const d = b.data as Record<string, unknown>;
    if (b.type === "hero" && isArt(d.image)) out.push({ pageId: page.id, blockId: b.id, path: ["image"], prompt: `${business}, ${text(d.title)}, inviting interior, wide shot, no people's faces, ${style}` });
    if (b.type === "imageText" && isArt(d.image)) out.push({ pageId: page.id, blockId: b.id, path: ["image"], prompt: `${business}, ${text(d.title)}, detail shot, ${style}` });
    if (b.type === "cta" && isArt(d.image)) out.push({ pageId: page.id, blockId: b.id, path: ["image"], prompt: `${business}, atmosphere, wide shot, ${style}` });
    if (b.type === "gallery") (d.items as Record<string, unknown>[] | undefined)?.forEach((it, i) => {
      if (isArt(it.image)) out.push({ pageId: page.id, blockId: b.id, path: ["items", i, "image"], prompt: `${business}, ${text(it.title)}${text(it.caption) ? `, ${text(it.caption)}` : ""}, ${style}` });
    });
  }
  return out;
}

export async function pendingPhotoSlots(): Promise<PhotoSlot[]> {
  const p = await pendingTemplate();
  const t = p && siteTemplate(p.id);
  if (!p || !t) return [];
  const pages = await getPages();
  return p.pages.flatMap((m) => {
    const page = pages.find((x) => x.id === m.id && !x.trashed);
    return page ? photoSlotsOf(page, t.business) : [];
  });
}

function setAt(blocks: Block[], blockId: string, path: (string | number)[], value: string): Block[] {
  return blocks.map((b) => {
    if (b.id !== blockId) return b;
    const data = structuredClone(b.data) as Record<string | number, unknown>;
    let o: Record<string | number, unknown> = data;
    for (const k of path.slice(0, -1)) {
      if (!o[k] || typeof o[k] !== "object") return b;
      o = o[k] as Record<string | number, unknown>;
    }
    o[path[path.length - 1]] = value;
    return { ...b, data };
  });
}

/** Changes a template page's blocks in its working copy (live page) or its content (draft). */
async function changeBlocks(pageId: string, by: string, change: (blocks: Block[]) => Block[]): Promise<boolean> {
  const r = await savePageChecked(pageId, undefined, (cur) => {
    const blocks = change(withStaged(cur).blocks ?? []);
    return stagesEdits(cur, true)
      ? { ...cur, staged: { ...cur.staged, blocks }, stagedBy: by, stagedAt: new Date().toISOString() }
      : { ...cur, blocks, updatedAt: new Date().toISOString() };
  });
  return "page" in r;
}

/** Makes one photo with Workers AI, stores it in Media and puts it in place of the template's artwork. */
export async function makeTemplatePhoto(slot: { pageId: string; blockId: string; path: (string | number)[] }, by: string): Promise<string> {
  const known = (await pendingPhotoSlots()).find((s) => s.pageId === slot.pageId && s.blockId === slot.blockId && JSON.stringify(s.path) === JSON.stringify(slot.path));
  if (!known) throw new Error("This picture is not part of the template being installed, or was already replaced.");
  const { generateImage } = await import("./ai/engine");
  const bytes = await generateImage(known.prompt);
  const png = bytes[0] === 0x89 && bytes[1] === 0x50;
  const id = randomUUID().slice(0, 12);
  const key = `${id}.${png ? "png" : "jpg"}`;
  await putMedia(key, bytes, png ? "image/png" : "image/jpeg");
  const url = `/api/media/${key}`;
  await addMedia({ id, key, url, filename: key, size: bytes.length, kind: "image", uploadedAt: new Date().toISOString(), folder: "templates", alt: known.prompt.split(",").slice(0, 2).join(",").trim() });
  await changeBlocks(known.pageId, by, (blocks) => setAt(blocks, known.blockId, known.path, url));
  return url;
}

// ─── Texts for the owner's business ─────────────────────

/** Texts the AI must not touch: placeholders the owner replaces with real content, and prices. */
const KEEP = /^(Add a real review here|Client name|Client|Team member)\b|^\s*(from\s+)?[$€£]|^MP$/;

/** Rewrites an installed template page's texts for the owner's business (working copy or draft; one AI call). */
export async function fillTemplatePage(pageId: string, business: string, by: string): Promise<number> {
  const p = await pendingTemplate();
  const t = p && siteTemplate(p.id);
  if (!p || !t || !p.pages.some((m) => m.id === pageId)) throw new Error("This page is not part of the template being installed.");
  const page = (await getPages()).find((x) => x.id === pageId && !x.trashed);
  if (!page) throw new Error("Page not found");
  const working = withStaged(page);
  const leaves: Localized[] = [];
  const visit = (v: unknown) => {
    if (Array.isArray(v)) return v.forEach(visit);
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (typeof o.en === "string" && "fr" in o) { if (o.en.trim() && !KEEP.test(o.en)) leaves.push(o as unknown as Localized); return; }
      Object.values(o).forEach(visit);
    }
  };
  const content = structuredClone({ title: working.title, description: working.description, blocks: working.blocks });
  visit(content);
  if (!leaves.length) return 0;
  const { adaptTexts } = await import("./ai/features");
  const next = await adaptTexts(leaves.map((l) => l.en), { business, template: t.business, page: text(working.title) });
  leaves.forEach((l, i) => {
    const v = next[i];
    if (typeof v !== "string" || !v.trim()) return;
    if (l.fr === l.en) l.fr = v; // the template mirrors English into the second language
    l.en = v;
  });
  const r = await savePageChecked(pageId, undefined, (cur) =>
    stagesEdits(cur, true)
      ? { ...cur, staged: { ...cur.staged, ...content }, stagedBy: by, stagedAt: new Date().toISOString() }
      : { ...cur, ...content, updatedAt: new Date().toISOString() });
  if (!("page" in r)) throw new Error("Page not found");
  return leaves.length;
}
