import { describe, expect, it } from "vitest";
import { placeBlocks, replaceBlock, columnsOf, allBlocks } from "@edgepress/core/block-tree";
import { detachSynced, fitsColumn, pagesUsing, resolveSynced, sectionContent, syncedRefs, type LibrarySection } from "@edgepress/core/sections";
import { cleanBlocks } from "@edgepress/core/block-clean";
import type { Block, Page } from "@edgepress/core/types";

const b = (id: string, type: Block["type"] = "richtext", data: Record<string, unknown> = {}): Block => ({ id, type, data });
const cols = (id: string, ...columns: Block[][]): Block => ({ id, type: "columns", data: { layout: "1-1", columns: columns.map((blocks) => ({ blocks })) } });
const synced = (id: string, ref: string, style?: Block["style"]): Block => ({ id, type: "synced", data: { ref }, ...(style ? { style } : {}) });
let n = 0;
const newId = () => `n${++n}`;
const section = (id: string, blocks: Block[], draft?: Block[]): LibrarySection => ({ id, name: id, blocks, draft, createdAt: "", updatedAt: "" });

describe("placing blocks (4.0 drag and drop)", () => {
  const tree = () => [b("a", "hero"), cols("c", [b("x")], []), b("d")];
  it("puts blocks before or after a block, in order", () => {
    expect(placeBlocks(tree(), [b("p"), b("q")], { anchorId: "d", side: "before" }).map((x) => x.id)).toEqual(["a", "c", "p", "q", "d"]);
    expect(placeBlocks(tree(), [b("p")], { anchorId: "a", side: "after" }).map((x) => x.id)).toEqual(["a", "p", "c", "d"]);
    expect(placeBlocks(tree(), [b("p")], { at: "start" }).map((x) => x.id)).toEqual(["p", "a", "c", "d"]);
    expect(placeBlocks(tree(), [b("p")], { at: "end" }).map((x) => x.id)).toEqual(["a", "c", "d", "p"]);
  });
  it("puts blocks into a column at a position, or next to a block in it", () => {
    const into = placeBlocks(tree(), [b("p")], { parentId: "c", column: 0, index: 0 });
    expect(columnsOf(into[1])[0].blocks.map((x) => x.id)).toEqual(["p", "x"]);
    const empty = placeBlocks(tree(), [b("p")], { parentId: "c", column: 1 });
    expect(columnsOf(empty[1])[1].blocks.map((x) => x.id)).toEqual(["p"]);
    const before = placeBlocks(tree(), [b("p")], { anchorId: "x", side: "before" });
    expect(columnsOf(before[1])[0].blocks.map((x) => x.id)).toEqual(["p", "x"]);
  });
  it("puts a full-width block next to the columns, never inside", () => {
    expect(placeBlocks(tree(), [b("h", "hero")], { parentId: "c", column: 0 }).map((x) => x.id)).toEqual(["a", "c", "h", "d"]);
    expect(placeBlocks(tree(), [b("h", "hero")], { anchorId: "x", side: "before" }).map((x) => x.id)).toEqual(["a", "h", "c", "d"]);
  });
  it("replaces a block with several", () => {
    expect(replaceBlock(tree(), "d", [b("p"), b("q")]).map((x) => x.id)).toEqual(["a", "c", "p", "q"]);
    expect(columnsOf(replaceBlock(tree(), "x", [b("p"), b("q")])[1])[0].blocks.map((x) => x.id)).toEqual(["p", "q"]);
  });
});

describe("section library and synced sections", () => {
  const lib = new Map([
    ["s1", section("s1", [b("h1", "header", { title: { en: "Live" } }), b("t1")], [b("h1", "header", { title: { en: "Draft" } })])],
    ["s2", section("s2", [cols("k", [b("y")], [b("z")])])],
  ]);
  const find = (ref: string) => lib.get(ref);

  it("lists the sections a tree uses, inside columns too", () => {
    expect(syncedRefs([synced("a", "s1"), cols("c", [synced("x", "s2")], [synced("y", "s1")])])).toEqual(["s1", "s2"]);
  });

  it("inline: visitors get the section's published blocks as the page's own", () => {
    const out = resolveSynced([b("a"), synced("s", "s1"), b("d")], find, { mode: "inline" });
    expect(out.map((x) => x.id)).toEqual(["a", "h1", "t1", "d"]);
    expect((out[1].data.title as Record<string, string>).en).toBe("Live");
  });

  it("attach: the synced block stays one unit and carries the working copy when asked", () => {
    const [one] = resolveSynced([synced("s", "s1")], find, { mode: "attach", draft: true });
    expect(one.type).toBe("synced");
    expect((one.data.resolved as Block[]).map((x) => (x.data.title as Record<string, string>).en)).toEqual(["Draft"]);
    expect(one.data).toMatchObject({ resolvedName: "s1", missing: false, hasDraft: true });
    const [gone] = resolveSynced([synced("s", "nope")], find, { mode: "attach" });
    expect(gone.data).toMatchObject({ missing: true, resolved: [] });
    expect(resolveSynced([synced("s", "nope")], find, { mode: "inline" })).toEqual([]);
  });

  it("in a column only blocks that fit a column are shown", () => {
    const out = resolveSynced([cols("c", [synced("s", "s2")], [])], find, { mode: "inline" });
    expect(columnsOf(out[0])[0].blocks).toEqual([]);
  });

  it("section content: cleaned, never another synced block, new ids on request", () => {
    const raw = [b("a", "header"), synced("x", "s1"), cols("c", [synced("y", "s2"), b("z")], []), { type: "nope" }];
    const kept = sectionContent(raw);
    expect(allBlocks(kept).map((x) => x.type)).toEqual(["header", "columns", "richtext"]);
    expect(kept[0].id).toBe("a");
    const fresh = sectionContent(raw, newId);
    expect(allBlocks(fresh).every((x) => x.id.startsWith("n"))).toBe(true);
  });

  it("fits a column only when every block does", () => {
    expect(fitsColumn([b("a"), b("i", "image")])).toBe(true);
    expect(fitsColumn([b("h", "hero")])).toBe(false);
    expect(fitsColumn([cols("c", [], [])])).toBe(false);
    expect(fitsColumn([])).toBe(false);
  });

  it("detach: each use becomes a copy in place, the block's own spacing kept", () => {
    const style = { spaceTop: "l" } as Block["style"];
    const out = detachSynced([b("a"), synced("s", "s1", style), synced("o", "s2")], "s1", lib.get("s1")!.blocks, newId);
    expect(out.map((x) => x.type)).toEqual(["richtext", "header", "richtext", "synced"]);
    expect(out[1].id).not.toBe("h1");
    expect(out[1].style).toEqual(style);
  });

  it("finds the pages that use a section, live or in a working copy, not in the Trash", () => {
    const page = (id: string, blocks: Block[], extra: Partial<Page> = {}): Page => ({ id, slug: id, status: "published", title: { en: id, fr: id }, description: { en: "", fr: "" }, blocks, updatedAt: "", ...extra });
    const pages = [page("p1", [synced("a", "s1")]), page("p2", [], { staged: { blocks: [synced("b", "s1")] } }), page("p3", [synced("c", "s1")], { trashed: true }), page("p4", [synced("d", "s2")])];
    expect(pagesUsing(pages, "s1").map((p) => p.id)).toEqual(["p1", "p2"]);
  });

  it("a synced block survives cleaning (it is a known block type, allowed in a column)", () => {
    const out = cleanBlocks([cols("c", [synced("x", "s1")], []), synced("y", "s2")]);
    expect(allBlocks(out).map((x) => x.type)).toEqual(["columns", "synced", "synced"]);
  });
});
