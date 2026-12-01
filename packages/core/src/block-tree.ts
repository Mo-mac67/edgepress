/**
 * Blocks form a shallow tree: a page is a list of blocks, and a "columns" block holds one more list per column
 * (one level, no columns inside columns). Every editor operation goes through these pure helpers, so the page
 * editor, the on-page canvas and the server agree on what a change does.
 */
import type { Block, BlockType } from "./types";

export type Column = { blocks: Block[] };
export const COLUMN_LAYOUTS = ["1-1", "1-2", "2-1", "1-1-1", "1-1-1-1"] as const;
export type ColumnLayout = (typeof COLUMN_LAYOUTS)[number];
export const layoutCount = (layout: string): number => (COLUMN_LAYOUTS.includes(layout as ColumnLayout) ? layout.split("-").length : 2);

/** Block types that may sit inside a column (full-width and nested layouts may not). */
export const NESTABLE: ReadonlySet<BlockType> = new Set<BlockType>([
  "header", "richtext", "image", "video", "embed", "html", "cards", "stats", "steps", "faq", "cta", "contactForm",
  "newsletter", "gallery", "testimonials", "spacer", "booking", "payment", "beforeAfter",
]);

export function columnsOf(block: Block): Column[] {
  if (block.type !== "columns") return [];
  const cols = block.data.columns;
  return Array.isArray(cols) ? cols.map((c) => ({ blocks: Array.isArray((c as Column)?.blocks) ? (c as Column).blocks : [] })) : [];
}

/** Every block of the tree, parents before their children. */
export function allBlocks(blocks: Block[]): Block[] {
  const out: Block[] = [];
  for (const b of blocks) {
    out.push(b);
    for (const c of columnsOf(b)) out.push(...allBlocks(c.blocks));
  }
  return out;
}

export type BlockLocation = { block: Block; index: number; parentId: string | null; column: number | null; siblings: Block[] };

export function findBlock(blocks: Block[], id: string): BlockLocation | null {
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.id === id) return { block: b, index: i, parentId: null, column: null, siblings: blocks };
    const cols = columnsOf(b);
    for (let c = 0; c < cols.length; c++) {
      const j = cols[c].blocks.findIndex((x) => x.id === id);
      if (j >= 0) return { block: cols[c].blocks[j], index: j, parentId: b.id, column: c, siblings: cols[c].blocks };
    }
  }
  return null;
}

/** Applies `change` to the list that holds `id` (the page, or one column). Returns a new tree. */
function editContainer(blocks: Block[], id: string, change: (list: Block[], index: number) => Block[]): Block[] {
  const i = blocks.findIndex((b) => b.id === id);
  if (i >= 0) return change(blocks.slice(), i);
  return blocks.map((b) => {
    const cols = columnsOf(b);
    const c = cols.findIndex((col) => col.blocks.some((x) => x.id === id));
    if (c < 0) return b;
    const next = cols.map((col, k) => (k === c ? { blocks: change(col.blocks.slice(), col.blocks.findIndex((x) => x.id === id)) } : col));
    return { ...b, data: { ...b.data, columns: next } };
  });
}

export function updateBlock(blocks: Block[], id: string, change: (b: Block) => Block): Block[] {
  return editContainer(blocks, id, (list, i) => { list[i] = change(list[i]); return list; });
}

export function removeBlock(blocks: Block[], id: string): Block[] {
  return editContainer(blocks, id, (list, i) => { list.splice(i, 1); return list; });
}

/** Moves a block one place up or down inside its own list. */
export function moveBlock(blocks: Block[], id: string, dir: -1 | 1): Block[] {
  return editContainer(blocks, id, (list, i) => {
    const j = i + dir;
    if (j < 0 || j >= list.length) return list;
    [list[i], list[j]] = [list[j], list[i]];
    return list;
  });
}

/** Moves a block to position `to` of its own list (drag and drop). */
export function reorderBlock(blocks: Block[], id: string, to: number): Block[] {
  return editContainer(blocks, id, (list, i) => {
    const [b] = list.splice(i, 1);
    list.splice(Math.max(0, Math.min(to, list.length)), 0, b);
    return list;
  });
}

/** New ids for a block and everything inside it. */
export function cloneBlock(block: Block, newId: () => string): Block {
  const copy: Block = { ...structuredClone(block), id: newId() };
  if (copy.type === "columns") copy.data.columns = columnsOf(copy).map((c) => ({ blocks: c.blocks.map((b) => cloneBlock(b, newId)) }));
  return copy;
}

export function duplicateBlock(blocks: Block[], id: string, newId: () => string): { blocks: Block[]; id: string | null } {
  let created: string | null = null;
  const next = editContainer(blocks, id, (list, i) => {
    const copy = cloneBlock(list[i], newId);
    created = copy.id;
    list.splice(i + 1, 0, copy);
    return list;
  });
  return { blocks: next, id: created };
}

/** Inserts after `afterId` (in the same list), or at the end of the page when afterId is null. */
export function insertBlock(blocks: Block[], block: Block, afterId: string | null): Block[] {
  if (!afterId) return [...blocks, block];
  const at = findBlock(blocks, afterId);
  if (!at) return [...blocks, block];
  if (at.parentId && !NESTABLE.has(block.type)) return insertBlock(blocks, block, at.parentId); // full-width: after the columns
  return editContainer(blocks, afterId, (list, i) => { list.splice(i + 1, 0, block); return list; });
}

/** Inserts into a column of a columns block (at the end by default). */
export function insertIntoColumn(blocks: Block[], parentId: string, column: number, block: Block, index?: number): Block[] {
  if (!NESTABLE.has(block.type)) return blocks;
  return updateBlock(blocks, parentId, (p) => {
    const cols = columnsOf(p);
    if (!cols[column]) return p;
    const list = cols[column].blocks.slice();
    list.splice(index ?? list.length, 0, block);
    return { ...p, data: { ...p.data, columns: cols.map((c, k) => (k === column ? { blocks: list } : c)) } };
  });
}

/** Moves a block into another column (or out of columns, after its parent when column is null). */
export function moveToColumn(blocks: Block[], id: string, target: { parentId: string; column: number } | null): Block[] {
  const at = findBlock(blocks, id);
  if (!at) return blocks;
  const without = removeBlock(blocks, id);
  if (!target) return at.parentId ? insertBlock(without, at.block, at.parentId) : blocks;
  if (!NESTABLE.has(at.block.type)) return blocks;
  return insertIntoColumn(without, target.parentId, target.column, at.block);
}

/** Changes the number of columns; blocks of removed columns move into the last remaining one. */
export function setColumnLayout(block: Block, layout: string): Block {
  const n = layoutCount(layout);
  const cols = columnsOf(block);
  const next: Column[] = Array.from({ length: n }, (_, i) => ({ blocks: cols[i]?.blocks.slice() ?? [] }));
  for (let i = n; i < cols.length; i++) next[n - 1].blocks.push(...cols[i].blocks);
  return { ...block, data: { ...block.data, layout, columns: next } };
}

/** Repairs a tree from an untrusted source: no columns inside columns, non-nestable blocks lifted out. */
export function normalizeTree(blocks: Block[]): Block[] {
  const out: Block[] = [];
  for (const b of blocks) {
    if (b.type !== "columns") { out.push(b); continue; }
    const lifted: Block[] = [];
    const cols = columnsOf(b).slice(0, 4).map((c) => ({
      blocks: c.blocks.filter((x) => {
        if (x && NESTABLE.has(x.type)) return true;
        if (x) lifted.push(...(x.type === "columns" ? columnsOf(x).flatMap((cc) => cc.blocks.filter((y) => y.type !== "columns")) : [x]));
        return false;
      }),
    }));
    const layout = COLUMN_LAYOUTS.includes(b.data.layout as ColumnLayout) && layoutCount(String(b.data.layout)) === cols.length ? String(b.data.layout) : (["1-1", "1-1", "1-1", "1-1-1", "1-1-1-1"][cols.length] ?? "1-1");
    out.push({ ...b, data: { ...b.data, layout, columns: cols.length ? cols : [{ blocks: [] }, { blocks: [] }] } }, ...lifted);
  }
  return out;
}

/** Applies `fn` to every block of the tree (children first, then the block holding them). */
export function mapTree(blocks: Block[], fn: (b: Block) => Block): Block[] {
  return blocks.map((b) => {
    if (b.type !== "columns") return fn(b);
    const columns = columnsOf(b).map((c) => ({ blocks: mapTree(c.blocks, fn) }));
    return fn({ ...b, data: { ...b.data, columns } });
  });
}
