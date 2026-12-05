import { beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

beforeAll(() => {
  process.env.EDGEPRESS_STORAGE = "fs";
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "ep-errlog-"));
});

import { clearErrors, getErrors, isControlFlow, recordError } from "@/lib/error-log";

describe("error log", () => {
  it("stores an error with its reference, without the query string", async () => {
    const ref = await recordError({ ref: "1234567890", kind: "page", message: "boom", stack: "Error: boom\n  at x", path: "/en/a?token=secret#x", method: "GET", route: "/[lang]/[...slug]" });
    expect(ref).toBe("1234567890");
    const [e] = await getErrors();
    expect(e).toMatchObject({ ref: "1234567890", kind: "page", message: "boom", path: "/en/a", method: "GET", route: "/[lang]/[...slug]" });
  });
  it("makes a reference when there is none (or it is not one)", async () => {
    expect(await recordError({ kind: "api", message: "x1" })).toMatch(/^E[0-9A-F]{10}$/);
    expect(await recordError({ ref: "<script>", kind: "api", message: "x2" })).toMatch(/^E[0-9A-F]{10}$/);
  });
  it("the same error at the same address is stored once a minute", async () => {
    await clearErrors();
    for (let i = 0; i < 5; i++) await recordError({ kind: "api", message: "storm", path: "/api/x" });
    await recordError({ kind: "api", message: "storm", path: "/api/y" });
    expect((await getErrors()).map((e) => e.path).sort()).toEqual(["/api/x", "/api/y"]);
  });
  it("newest first, long text clipped", async () => {
    await clearErrors();
    await recordError({ kind: "browser", message: "first" });
    await new Promise((r) => setTimeout(r, 5));
    await recordError({ kind: "browser", message: "m".repeat(5000), stack: "s".repeat(10000) });
    const list = await getErrors();
    expect(list[0].message.length).toBe(600);
    expect(list[0].stack?.length).toBe(4000);
    expect(list[1].message).toBe("first");
  });
  it("Next.js control flow (not found, redirect) is not an error", () => {
    expect(isControlFlow({ digest: "NEXT_NOT_FOUND" })).toBe(true);
    expect(isControlFlow({ digest: "NEXT_REDIRECT;replace;/en;307;" })).toBe(true);
    expect(isControlFlow({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" })).toBe(true);
    expect(isControlFlow(new Error("real"))).toBe(false);
  });
});
