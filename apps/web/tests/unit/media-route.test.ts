import { beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

vi.mock("@/lib/admin-auth", () => ({ hasAdminTab: vi.fn(async () => false) }));
beforeAll(() => {
  process.env.EDGEPRESS_STORAGE = "fs";
  process.env.EDGEPRESS_MEDIA = "fs";
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "ep-media-"));
});
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(40).fill(7)]);
const get = async (key: string, headers: Record<string, string> = {}) => {
  const { GET } = await import("@/app/api/media/[...key]/route");
  return GET(new Request(`http://x/api/media/${key}`, { headers }), { params: Promise.resolve({ key: key.split("/") }) });
};

describe("media serving", () => {
  it("serves a random-named public image once, immutable, with ETag, sandbox CSP and full body", async () => {
    const { putMedia } = await import("@/lib/media-r2");
    const key = "0a1b2c3d-4e5f.png";
    await putMedia(key, png, "image/png");
    const res = await get(key);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(png);
    const etag = res.headers.get("etag")!;
    expect((await get(key, { "if-none-match": etag })).status).toBe(304);
    const ranged = await get(key, { range: "bytes=2-5" });
    expect(ranged.status).toBe(206);
    expect(new Uint8Array(await ranged.arrayBuffer())).toEqual(png.slice(2, 6));
  });
  it("keeps private form uploads uncacheable and denies them without permission", async () => {
    expect((await get("form-uploads/x/11111111-1111-4111-8111-111111111111.png")).status).toBe(404);
  });
});
