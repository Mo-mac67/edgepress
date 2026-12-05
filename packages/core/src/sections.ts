/**
 * 4.0 section library. A section is one or more blocks saved from a page under a name. It goes onto other pages
 * either as a copy (blocks of their own, independent from then on) or synced: a `synced` block that names the
 * section, so the section is edited once and every page that uses it changes.
 *
 * A section has a working copy (`draft`), like a page: the editor canvas shows it, visitors keep seeing `blocks`
 * until someone who may publish publishes it. A section never holds a synced block itself (one level: no loops).
 */
import type { Block, Page } from "./types";
import { allBlocks, cloneBlock, columnsOf, NESTABLE } from "./block-tree";
import { cleanBlocks } from "./block-clean";

export interface LibrarySection {
  id: string;
  name: string;
  /** What visitors see wherever the section is synced. */
  blocks: Block[];
  /** Unpublished changes (shown in the editor only). */
  draft?: Block[];
  createdAt: string;
  updatedAt: string;
  updatedBy?: string;
  draftAt?: string;
  draftBy?: string;
}

export const MAX_SECTIONS = 200;
export const MAX_SECTION_BLOCKS = 60;
export const MAX_SECTION_NAME = 80;

/** A synced block's own data on the canvas and in a rendered page: the section's blocks, attached for rendering. */
export type SyncedData = { ref: string; resolved?: Block[]; resolvedName?: string; missing?: boolean; hasDraft?: boolean };

/** The section's blocks: its working copy when `draft` is asked for and there is one, otherwise the live ones. */
export function sectionBlocks(s: LibrarySection, draft = false): Block[] {
  return draft && s.draft ? s.draft : s.blocks;
}

export function cleanSectionName(raw: unknown): string {
  return String(raw ?? "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_SECTION_NAME);
}

/** Every section a tree uses as synced (each once, in order of appearance). */
export function syncedRefs(blocks: Block[]): string[] {
  const out = new Set<string>();
  for (const b of allBlocks(blocks)) if (b.type === "synced" && typeof b.data.ref === "string" && b.data.ref) out.add(b.data.ref);
  return [...out];
}

/** Without synced blocks, inside columns too. */
function withoutSynced(list: Block[]): Block[] {
  return list
    .filter((b) => b.type !== "synced")
    .map((b) => (b.type === "columns" ? { ...b, data: { ...b.data, columns: columnsOf(b).map((c) => ({ blocks: withoutSynced(c.blocks) })) } } : b));
}

/**
 * Blocks a section may hold, from an untrusted source (the editor): cleaned like page blocks, without synced
 * blocks, and with resolved data a canvas may have attached removed. With `newId`, every block gets a new id (a
 * new section is a copy of the page's blocks, not the same blocks).
 */
export function sectionContent(raw: unknown, newId?: () => string): Block[] {
  const list = withoutSynced(cleanBlocks(raw, MAX_SECTION_BLOCKS));
  return newId ? list.map((b) => cloneBlock(b, newId)) : list;
}

/** True when every block of the list may sit inside a column (so the section may be inserted into one). */
export function fitsColumn(blocks: Block[]): boolean {
  return blocks.length > 0 && blocks.every((b) => NESTABLE.has(b.type) && b.type !== "synced" && b.type !== "columns");
}

/**
 * Synced blocks with their section's blocks.
 *
 * "attach" (rendering): the synced block stays one unit (selectable on the canvas, with its own spacing and
 * device visibility) and carries the section's blocks in data.resolved; the renderer shows them as if they were
 * the page's own. "inline" (reading a page's content: payments, search, descriptions): each synced block is
 * replaced by the section's blocks. A section that no longer exists leaves nothing for visitors.
 * Inside a column only blocks that fit a column are kept.
 */
export function resolveSynced(blocks: Block[], find: (ref: string) => LibrarySection | undefined, opts: { mode: "inline" | "attach"; draft?: boolean }): Block[] {
  const walk = (list: Block[], inColumn: boolean): Block[] =>
    list.flatMap((b) => {
      if (b.type === "columns") return [{ ...b, data: { ...b.data, columns: columnsOf(b).map((c) => ({ blocks: walk(c.blocks, true) })) } }];
      if (b.type !== "synced") return [b];
      const s = find(String(b.data.ref ?? ""));
      let inner = s ? withoutSynced(sectionBlocks(s, opts.draft)) : [];
      if (inColumn) inner = inner.filter((x) => NESTABLE.has(x.type) && x.type !== "columns");
      if (opts.mode === "inline") return inner;
      const data: SyncedData = { ref: String(b.data.ref ?? ""), resolved: inner, resolvedName: s?.name ?? "", missing: !s, hasDraft: !!s?.draft };
      return [{ ...b, data }];
    });
  return walk(blocks, false);
}

/** Pages (not in the Trash) whose live blocks or working copy use the section. */
export function pagesUsing(pages: Page[], id: string): Page[] {
  return pages.filter((p) => !p.trashed && (syncedRefs(p.blocks ?? []).includes(id) || syncedRefs(p.staged?.blocks ?? []).includes(id)));
}

/** Each synced block naming `id` becomes a copy of `content` (new ids), in place. Inside a column only blocks
 *  that fit a column are kept. */
export function detachSynced(blocks: Block[], id: string, content: Block[], newId: () => string): Block[] {
  const walk = (list: Block[], inColumn: boolean): Block[] =>
    list.flatMap((b) => {
      if (b.type === "columns") return [{ ...b, data: { ...b.data, columns: columnsOf(b).map((c) => ({ blocks: walk(c.blocks, true) })) } }];
      if (b.type !== "synced" || b.data.ref !== id) return [b];
      const copy = withoutSynced(content).filter((x) => !inColumn || (NESTABLE.has(x.type) && x.type !== "columns")).map((x) => cloneBlock(x, newId));
      // The synced block's own spacing and device visibility go to the copy's first block.
      if (b.style && copy[0] && !copy[0].style) copy[0] = { ...copy[0], style: b.style };
      return copy;
    });
  return walk(blocks, false);
}
