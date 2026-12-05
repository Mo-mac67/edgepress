import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";

const dir = `.tmp-one-click-${process.pid}`;
const saved = { ...process.env };
beforeAll(() => {
  process.env.EDGEPRESS_STORAGE = "fs";
  process.env.DATA_DIR = dir;
});
afterAll(() => { rmSync(dir, { recursive: true, force: true }); process.env = saved; });

describe("4.0 one-click update", () => {
  it("splits migrations into statements: quotes, comments and trigger bodies kept whole", async () => {
    const { splitSql } = await import("@/lib/one-click-update");
    const sql = `-- a comment; with a semicolon
CREATE TABLE a (id INTEGER, note TEXT DEFAULT 'x;y', "we;ird" TEXT); /* block; comment */
CREATE TRIGGER t AFTER INSERT ON a BEGIN
  UPDATE a SET note = 'z' WHERE id = new.id;
  DELETE FROM a WHERE id < 0;
END;
INSERT INTO a (note) VALUES ('it''s; fine')`;
    const parts = splitSql(sql);
    expect(parts).toHaveLength(3);
    expect(parts[0]).toContain(`DEFAULT 'x;y', "we;ird" TEXT)`);
    expect(parts[1]).toMatch(/^CREATE TRIGGER t[\s\S]*DELETE FROM a WHERE id < 0;\s*END$/);
    expect(parts[2]).toBe("INSERT INTO a (note) VALUES ('it''s; fine')");
    expect(splitSql("  ;; \n")).toEqual([]);
  });

  it("is offered only to toolkit sites on D1 with an update source", async () => {
    const { oneClickAvailability } = await import("@/lib/one-click-update");
    process.env.EDGEPRESS_SOURCE_REPO = "https://github.com/someone/site";
    expect(oneClickAvailability().available).toBe(false);
    delete process.env.EDGEPRESS_SOURCE_REPO;
    process.env.EDGEPRESS_WORKER_NAME = "my-site";
    process.env.EDGEPRESS_STORAGE = "d1";
    process.env.EDGEPRESS_UPDATE_REPO = "Mo-mac67/edgepress";
    expect(oneClickAvailability()).toEqual({ available: true });
    process.env.EDGEPRESS_WORKER_NAME = "Bad Name!";
    expect(oneClickAvailability().available).toBe(false);
    process.env.EDGEPRESS_WORKER_NAME = "my-site";
    process.env.EDGEPRESS_STORAGE = "fs";
    expect(oneClickAvailability().reason).toMatch(/D1/);
  });

  it("never sends the update steps anywhere but Cloudflare and GitHub (test origins only with the test switch)", async () => {
    process.env.EDGEPRESS_STORAGE = "d1";
    process.env.EDGEPRESS_UPDATE_TEST_ORIGIN = "http://127.0.0.1:9";
    delete process.env.EDGEPRESS_E2E_FAULTS;
    const calls: string[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (u: RequestInfo | URL) => { calls.push(String(u)); return new Response(JSON.stringify({ success: false, errors: [{ message: "no" }] }), { status: 401 }); }) as typeof fetch;
    try {
      const { planUpdate } = await import("@/lib/one-click-update");
      await expect(planUpdate("x".repeat(40))).rejects.toThrow(/token/i);
      expect(calls.length).toBeGreaterThan(0);
      expect(calls.every((c) => c.startsWith("https://api.cloudflare.com/client/v4/"))).toBe(true);
    } finally {
      globalThis.fetch = real;
    }
  });
});
