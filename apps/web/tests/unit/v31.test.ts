import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

vi.mock("server-only", () => ({}));
beforeAll(() => {
  process.env.EDGEPRESS_STORAGE = "fs";
  process.env.EDGEPRESS_MEDIA = "fs";
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "ep-31-"));
  process.env.ADMIN_SECRET = "a".repeat(48);
});
afterEach(() => vi.unstubAllGlobals());

// The 3.1 starter sites became the 4.0 template library: see site-templates.test.ts.

describe("3.1 media organisation", () => {
  it("normalises folders and tags", async () => {
    const { cleanFolder, cleanTags } = await import("@/lib/cms-store");
    expect(cleanFolder(" brand / ../logos/./x ")).toBe("brand/logos/x");
    expect(cleanFolder("a/b/c/d/e")).toBe("a/b/c/d");
    expect(cleanTags("Hero, hero , Summer,,")).toEqual(["hero", "summer"]);
  });
  it("image loader asks the media route for a width only for uploads", async () => {
    const loader = (await import("@/lib/image-loader")).default;
    expect(loader({ src: "/api/media/abc.jpg", width: 640 })).toBe("/api/media/abc.jpg?w=640");
    expect(loader({ src: "https://example.com/a.jpg", width: 640 })).toBe("https://example.com/a.jpg");
  });
});

describe("3.1 Cloudflare domain token", () => {
  const verify = (expires_on?: string) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: true, result: { id: "x", status: "active", expires_on } }))));
  const token = "T".repeat(40);
  it("refuses a domain token that never expires", async () => {
    verify(undefined);
    const { saveToken } = await import("@/lib/cloudflare-api");
    await expect(saveToken("domain", token)).rejects.toThrow(/never expires/);
  });
  it("refuses a domain token valid for more than 24 hours", async () => {
    verify(new Date(Date.now() + 3 * 86400000).toISOString());
    const { saveToken } = await import("@/lib/cloudflare-api");
    await expect(saveToken("domain", token)).rejects.toThrow(/more than 24 hours/);
  });
  it("accepts a 24-hour domain token and forgets it once expired", async () => {
    verify(new Date(Date.now() + 3600000).toISOString());
    const { saveToken, getToken } = await import("@/lib/cloudflare-api");
    await saveToken("domain", token);
    expect((await getToken("domain"))?.token).toBe(token);
    const { atomicUpdate } = await import("@/lib/storage");
    await atomicUpdate<Record<string, { expiresOn?: string }>, null>("cloudflare-tokens.json", {}, (t) => ({ next: { ...t, domain: { ...t.domain, expiresOn: new Date(Date.now() - 1000).toISOString() } }, result: null }));
    expect(await getToken("domain")).toBeNull();
  });
  it("accepts a read-only analytics token without an end date", async () => {
    verify(undefined);
    const { saveToken, getToken } = await import("@/lib/cloudflare-api");
    await saveToken("analytics", token);
    expect(await getToken("analytics")).not.toBeNull();
  });
});
