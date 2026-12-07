/**
 * Blocks from an untrusted source (the editor, an import, an AI answer): unknown types and malformed entries are
 * dropped, ids are made safe and unique, styles keep only known values, and columns hold only nestable blocks.
 */
import { BLOCKS, type Block, type BlockType } from "./types";
import { cleanStyle } from "./block-style";
import { columnsOf, normalizeTree } from "./block-tree";

const newId = () => Math.random().toString(36).slice(2, 10);

export function cleanBlocks(raw: unknown, maxBlocks = 400): Block[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  let count = 0;
  const one = (b: unknown): Block | null => {
    if (!b || typeof b !== "object" || count >= maxBlocks) return null;
    const o = b as Record<string, unknown>;
    if (typeof o.type !== "string" || !Object.hasOwn(BLOCKS, o.type)) return null;
    let id = typeof o.id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(o.id) ? o.id : newId();
    while (seen.has(id)) id = newId();
    seen.add(id);
    count++;
    const data = o.data && typeof o.data === "object" && !Array.isArray(o.data) ? { ...(o.data as Record<string, unknown>) } : {};
    const block: Block = { id, type: o.type as BlockType, data };
    const style = cleanStyle(o.style);
    if (style) block.style = style;
    if (block.type === "columns") {
      const cols = Array.isArray(data.columns) ? (data.columns as unknown[]) : [];
      block.data.columns = cols.slice(0, 4).map((c) => ({ blocks: list((c as { blocks?: unknown })?.blocks) }));
    }
    return block;
  };
  const list = (v: unknown): Block[] => (Array.isArray(v) ? v.map(one).filter((x): x is Block => !!x) : []);
  const out = normalizeTree(list(raw));
  // Columns lose their inner blocks' columns key if something odd arrived.
  for (const b of out) if (b.type === "columns" && !columnsOf(b).length) b.data.columns = [{ blocks: [] }, { blocks: [] }];
  return out;
}
