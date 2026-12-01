import { describe, expect, it } from "vitest";
import {
  allBlocks, cloneBlock, columnsOf, duplicateBlock, findBlock, insertBlock, insertIntoColumn, mapTree, moveBlock, moveToColumn,
  normalizeTree, removeBlock, reorderBlock, setColumnLayout, updateBlock,
} from "@edgepress/core/block-tree";
import { blockStyleCss, cleanStyle, effectiveStyle, setDeviceStyle } from "@edgepress/core/block-style";
import { cleanBlocks } from "@edgepress/core/block-clean";
import type { Block } from "@edgepress/core/types";

const b = (id: string, type: Block["type"] = "richtext"): Block => ({ id, type, data: {} });
const cols = (id: string, ...columns: Block[][]): Block => ({ id, type: "columns", data: { layout: columns.length === 3 ? "1-1-1" : "1-1", columns: columns.map((blocks) => ({ blocks })) } });
let n = 0;
const newId = () => `n${++n}`;

describe("block tree", () => {
  const tree = () => [b("a", "hero"), cols("c", [b("x"), b("y", "image")], [b("z")]), b("d")];

  it("finds blocks at any depth and lists them in order", () => {
    expect(allBlocks(tree()).map((x) => x.id)).toEqual(["a", "c", "x", "y", "z", "d"]);
    expect(findBlock(tree(), "y")).toMatchObject({ index: 1, parentId: "c", column: 0 });
    expect(findBlock(tree(), "d")).toMatchObject({ index: 2, parentId: null, column: null });
    expect(findBlock(tree(), "nope")).toBeNull();
  });

  it("moves, reorders, removes and updates inside the right list only", () => {
    expect(allBlocks(moveBlock(tree(), "y", -1)).map((x) => x.id)).toEqual(["a", "c", "y", "x", "z", "d"]);
    expect(moveBlock(tree(), "a", -1).map((x) => x.id)).toEqual(["a", "c", "d"]); // already first
    expect(reorderBlock(tree(), "d", 0).map((x) => x.id)).toEqual(["d", "a", "c"]);
    expect(allBlocks(removeBlock(tree(), "x")).map((x) => x.id)).toEqual(["a", "c", "y", "z", "d"]);
    const u = updateBlock(tree(), "z", (blk) => ({ ...blk, data: { html: "hi" } }));
    expect(findBlock(u, "z")!.block.data).toEqual({ html: "hi" });
    expect(tree()[1]).toEqual(cols("c", [b("x"), b("y", "image")], [b("z")])); // inputs are never changed
  });

  it("duplicates a block with new ids everywhere inside it", () => {
    const r = duplicateBlock(tree(), "c", newId);
    const copy = r.blocks[2];
    expect(copy.type).toBe("columns");
    expect(copy.id).not.toBe("c");
    expect(allBlocks([copy]).map((x) => x.id).filter((id) => ["c", "x", "y", "z"].includes(id))).toEqual([]);
    expect(cloneBlock(b("q"), newId).id).not.toBe("q");
  });

  it("inserts after a block, into a column, and keeps full-width blocks out of columns", () => {
    expect(insertBlock(tree(), b("new"), "a").map((x) => x.id)).toEqual(["a", "new", "c", "d"]);
    expect(findBlock(insertBlock(tree(), b("new"), "x"), "new")).toMatchObject({ parentId: "c", column: 0, index: 1 });
    // A hero cannot sit in a column: it goes after the columns block.
    expect(findBlock(insertBlock(tree(), b("h", "hero"), "x"), "h")).toMatchObject({ parentId: null, index: 2 });
    expect(findBlock(insertIntoColumn(tree(), "c", 1, b("w")), "w")).toMatchObject({ column: 1, index: 1 });
    expect(insertIntoColumn(tree(), "c", 1, b("h", "hero"))).toEqual(tree());
  });

  it("moves blocks between columns and out of them", () => {
    expect(findBlock(moveToColumn(tree(), "x", { parentId: "c", column: 1 }), "x")).toMatchObject({ column: 1 });
    expect(findBlock(moveToColumn(tree(), "x", null), "x")).toMatchObject({ parentId: null, index: 2 });
  });

  it("changes the number of columns without losing blocks", () => {
    const three = cols("c", [b("x")], [b("y")], [b("z")]);
    const two = setColumnLayout(three, "1-2");
    expect(columnsOf(two).map((c) => c.blocks.map((x) => x.id))).toEqual([["x"], ["y", "z"]]);
    expect(columnsOf(setColumnLayout(two, "1-1-1-1"))).toHaveLength(4);
  });

  it("repairs untrusted trees: no columns in columns, full-width blocks lifted out", () => {
    const bad = [cols("c", [b("h", "hero"), cols("inner", [b("deep")])], [b("ok")])];
    const fixed = normalizeTree(bad);
    expect(fixed.map((x) => x.id)).toEqual(["c", "h", "deep"]);
    expect(columnsOf(fixed[0]).map((c) => c.blocks.map((x) => x.id))).toEqual([[], ["ok"]]);
  });

  it("maps every block, nested ones included", () => {
    const ids: string[] = [];
    mapTree(tree(), (x) => { ids.push(x.id); return x; });
    expect(ids.sort()).toEqual(["a", "c", "d", "x", "y", "z"]);
  });
});

describe("block style", () => {
  it("keeps only known values", () => {
    expect(cleanStyle({ spaceTop: "xl", width: "huge", background: "custom", customBg: "red", text: "light", anchor: "1bad", mobile: { hidden: true, align: "left" } }))
      .toEqual({ spaceTop: "xl", background: "custom", text: "light", mobile: { hidden: true } });
    expect(cleanStyle({ spaceTop: "default" })).toBeUndefined();
    expect(cleanStyle("nope")).toBeUndefined();
  });

  it("compiles to scoped CSS with device rules", () => {
    const css = blockStyleCss({ id: "ab", style: { background: "dark", spaceTop: "none", tablet: { width: "full" }, mobile: { hidden: true } } });
    expect(css).toContain('[data-ep-s="ab"]{background:#111318');
    expect(css).toContain("--color-ink:#ffffff"); // light text on a dark background
    expect(css).toContain("color:var(--color-ink)");
    expect(css).toContain("@media (max-width:1023.98px){");
    expect(css).toMatch(/@media \(max-width:767\.98px\)\{\[data-ep-s="ab"\]\{display:none!important\}\}/);
    // The canvas keeps hidden blocks visible (faded) so they can be selected.
    expect(blockStyleCss({ id: "ab", style: { hidden: true } }, true)).toContain("opacity:.35");
    expect(blockStyleCss({ id: "ab" })).toBe("");
    // A theme colour as background is not set to itself (that would make it invalid).
    const sand = blockStyleCss({ id: "s", style: { background: "sand" } });
    expect(sand).toContain("background:var(--color-sand)");
    expect(sand).not.toContain("--color-sand:var(--color-sand)");
    expect(sand).toContain("--color-surface:var(--color-sand)");
  });

  it("never lets a value break out of the CSS", () => {
    const css = blockStyleCss({ id: 'x"]{}*{color:red', style: { background: "custom", customBg: "#000000}body{x" as string } });
    expect(css).not.toContain("body{");
    expect(css).not.toContain('"]{}*');
  });

  it("reads and writes values per device", () => {
    let s = setDeviceStyle(undefined, "desktop", "spaceTop", "l");
    s = setDeviceStyle(s, "mobile", "spaceTop", "s");
    expect(effectiveStyle(s, "desktop").spaceTop).toBe("l");
    expect(effectiveStyle(s, "tablet").spaceTop).toBe("l"); // follows desktop
    expect(effectiveStyle(s, "mobile").spaceTop).toBe("s");
    s = setDeviceStyle(s, "mobile", "spaceTop", "default");
    expect(s?.mobile).toBeUndefined();
  });
});

describe("block sanitizer", () => {
  it("drops unknown blocks, fixes ids and cleans styles and columns", () => {
    const out = cleanBlocks([
      { id: "a", type: "richtext", data: { html: { en: "x" } }, style: { spaceTop: "m", evil: 1 } },
      { id: "a", type: "image", data: {} },
      { id: "x y", type: "nope", data: {} },
      "junk",
      { id: "c", type: "columns", data: { columns: [{ blocks: [{ id: "i", type: "hero", data: {} }, { id: "j", type: "richtext", data: {} }] }] } },
    ]);
    expect(out.map((x) => x.type)).toEqual(["richtext", "image", "columns", "hero"]);
    expect(out[0].style).toEqual({ spaceTop: "m" });
    expect(out[1].id).not.toBe("a"); // ids stay unique
    expect(columnsOf(out[2])[0].blocks.map((x) => x.id)).toEqual(["j"]);
    expect(cleanBlocks("nope")).toEqual([]);
    // Names every object inherits are not block types.
    expect(cleanBlocks([{ id: "p", type: "constructor", data: {} }, { id: "q", type: "__proto__", data: {} }, { id: "r", type: "toString", data: {} }])).toEqual([]);
  });
});
