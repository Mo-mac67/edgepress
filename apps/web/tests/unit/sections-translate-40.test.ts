import { beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

beforeAll(() => {
  process.env.EDGEPRESS_STORAGE = "fs";
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "ep-sectr-"));
});

import { createSection, getSections, translateSections, updateSection } from "@/lib/section-library";
import type { Block } from "@/lib/cms-types";

/** A stand-in for the AI: French is "FR " + the English. */
const fake = async (blocks: Block[]) => JSON.parse(JSON.stringify(blocks, (k, v) => (v && typeof v === "object" && !Array.isArray(v) && "en" in v && "fr" in v ? { ...v, fr: v.en ? `FR ${v.en}` : "" } : v))) as Block[];
const titleFr = (b: Block[] | undefined) => (b?.[0]?.data.title as { fr: string } | undefined)?.fr;
const block = (en: string): Block => ({ id: "b1", type: "header", data: { eyebrow: { en: "", fr: "" }, title: { en, fr: "" }, subtitle: { en: "", fr: "" }, align: "center" } });

describe("AI translation of synced sections (4.0)", () => {
  it("translates a page's sections as working copies, and the whole library as published", async () => {
    const a = await createSection({ name: "Hours", blocks: [block("Open every day")], by: "super" });
    const b = await createSection({ name: "Banner", blocks: [block("Book now")], by: "super" });
    if ("error" in a || "error" in b) throw new Error("not created");

    expect(await translateSections([a.id], fake, { asDraft: true, by: "super" })).toBe(1);
    let [sa, sb] = await getSections();
    expect(titleFr(sa.blocks)).toBe(""); // visitors still see the published words
    expect(titleFr(sa.draft)).toBe("FR Open every day");
    expect(sb.draft).toBeUndefined();

    // The whole site: published at once, a pending working copy is translated too.
    await updateSection(b.id, { draft: [block("Book today")] }, "super");
    expect(await translateSections("all", fake, { asDraft: false, by: "super" })).toBe(2);
    [sa, sb] = await getSections();
    expect(titleFr(sb.blocks)).toBe("FR Book now");
    expect(titleFr(sb.draft)).toBe("FR Book today");
  });

  it("keeps a section's words when its translation fails", async () => {
    const before = await getSections();
    expect(await translateSections("all", async () => { throw new Error("AI down"); }, { asDraft: false, by: "super" })).toBe(0);
    expect(await getSections()).toEqual(before);
  });
});
