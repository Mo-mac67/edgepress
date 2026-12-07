import { beforeAll, describe, expect, it, vi } from "vitest";
import { join } from "node:path";
import { FakeD1 } from "../helpers/fake-d1";

vi.setConfig({ testTimeout: 60_000 });
const d1 = new FakeD1(join(__dirname, "../../migrations"));
process.env.EDGEPRESS_STORAGE = "d1";

import { setPlatformEnvSource } from "@edgepress/core/platform";
import { atomicUpdate, deleteJsonDoc, listJsonDocs, readJsonDoc, readJsonDocsByPrefix, restoreJsonDocs, writeJsonDoc } from "@/lib/storage";

const big = (n: number, ch = "ص") => Array.from({ length: n }, (_, i) => ({ id: i, html: ch.repeat(2000) + "😀" }));
const rows = () => d1.db.prepare("SELECT key, length(value) AS n FROM edgepress_docs ORDER BY key").all() as { key: string; n: number }[];
const maxRowBytes = () => Math.max(...(d1.db.prepare("SELECT length(CAST(value AS BLOB)) AS b FROM edgepress_docs").all() as { b: number }[]).map((r) => r.b));

beforeAll(() => setPlatformEnvSource(() => ({ APP_DB: d1 })));

describe("documents larger than a D1 row (2 MB)", () => {
  it("are stored in pieces and read back whole", async () => {
    const value = big(800); // ~3.2 MB of Persian text and emoji
    await writeJsonDoc("cms-pages.json", value);
    expect(maxRowBytes()).toBeLessThan(2_000_000);
    expect(rows().filter((r) => r.key.startsWith("__chunk.cms-pages.json~")).length).toBeGreaterThan(1);
    expect(await readJsonDoc("cms-pages.json", null)).toEqual(value);
    expect(await listJsonDocs("")).not.toContain(expect.stringMatching(/^__chunk/));
  });
  it("stay whole through atomic updates, shrinking and growing", async () => {
    await atomicUpdate<{ id: number }[], null>("cms-pages.json", [], (cur) => ({ next: [...cur, { id: -1, html: "x" }] as never, result: null }));
    const after = await readJsonDoc<{ id: number }[]>("cms-pages.json", []);
    expect(after).toHaveLength(801);
    expect(rows().filter((r) => r.key.startsWith("__chunk.")).every((r) => r.key.includes("~"))).toBe(true);
    const versions = new Set(rows().filter((r) => r.key.startsWith("__chunk.")).map((r) => r.key.split("~")[1]));
    expect(versions.size).toBe(1); // the previous version's pieces were removed
    await atomicUpdate<unknown[], null>("cms-pages.json", [], () => ({ next: [{ id: 1 }], result: null }));
    expect(rows().some((r) => r.key.startsWith("__chunk."))).toBe(false);
    expect(await readJsonDoc("cms-pages.json", null)).toEqual([{ id: 1 }]);
  });
  it("are restored, listed by prefix and deleted with their pieces", async () => {
    await restoreJsonDocs([["cms-posts.json", big(700, "a".repeat(3))], ["small.json", { ok: true }]]);
    expect(maxRowBytes()).toBeLessThan(2_000_000);
    const listed = await readJsonDocsByPrefix<unknown[]>("cms-");
    expect(listed.find((d) => d.key === "cms-posts.json")?.value).toHaveLength(700);
    expect(listed.some((d) => d.key.startsWith("__chunk"))).toBe(false);
    await deleteJsonDoc("cms-posts.json");
    expect(rows().some((r) => r.key.startsWith("__chunk.cms-posts.json"))).toBe(false);
  });
});
