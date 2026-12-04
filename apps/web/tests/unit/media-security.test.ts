import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GET } from "@/app/api/media/[...key]/route";
import { putMedia } from "@/lib/media-r2";
import { mediaAccess, mediaType } from "@/lib/media-security";
import { readBoundedBody, RequestBodyTooLarge } from "@/lib/request-body";

vi.mock("@/lib/admin-auth", () => ({ hasAdminTab: async () => false }));

describe("media access policy", () => {
  it("recognizes old and new WordPress attachment paths without exposing other namespaces", () => {
    expect(mediaAccess(["wp-import", "cover.jpg"])).toBe("public");
    expect(mediaAccess(["wp-import", `${"a".repeat(64)}.avif`])).toBe("public");
    expect(mediaAccess(["wp-import", "cover.svg"])).toBe("public"); // 3.8: SVG is stored only after cleaning
    expect(mediaAccess(["wp-import", "cover.html"])).toBe("deny");
    expect(mediaAccess(["backups", "archive.pdf"])).toBe("deny");
    expect(mediaAccess(["form-uploads", "contact", "attachment.pdf"])).toBe("private");
  });

  it("classifies supported content by bytes rather than file name", () => {
    expect(mediaType(new TextEncoder().encode("%PDF-1.7"))).toBe("application/pdf");
    expect(mediaType(new TextEncoder().encode("plain text"))).toBeNull();
  });
});

describe("bounded request bodies", () => {
  it("accepts bytes within the configured limit", async () => {
    const body = await readBoundedBody(new Request("https://example.test", { method: "POST", body: "body" }), 4);
    expect(new TextDecoder().decode(body)).toBe("body");
  });

  it("rejects oversized bodies even without a declared length", async () => {
    const request = new Request("https://example.test", { method: "POST", body: "long body" });
    expect(request.headers.has("content-length")).toBe(false);
    await expect(readBoundedBody(request, 4)).rejects.toBeInstanceOf(RequestBodyTooLarge);
  });
});

describe("media responses on filesystem storage", () => {
  let dir: string;
  const preview = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, ...new Array<number>(100).fill(42)]);

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ep-media-"));
    vi.stubEnv("DATA_DIR", dir);
    vi.stubEnv("EDGEPRESS_MEDIA", "fs");
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });

  it("serves only the requested bytes with content identified from the file header", async () => {
    await putMedia("wp-import/photo.png", preview, "application/octet-stream");
    const request = new Request("https://example.test", { headers: { Range: "bytes=20-23" } });
    const response = await GET(request, { params: Promise.resolve({ key: ["wp-import", "photo.png"] }) });
    expect(response.status).toBe(206);
    expect(response.headers.get("Content-Range")).toBe("bytes 20-23/108");
    expect(response.headers.get("Content-Type")).toBe("image/png");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(preview.slice(20, 24));
  });

  it("denies private form media without the forms permission", async () => {
    const key = ["form-uploads", "contact", "photo.png"];
    await putMedia(key.join("/"), preview, "image/png");
    const response = await GET(new Request("https://example.test"), { params: Promise.resolve({ key }) });
    expect(response.status).toBe(404);
  });
});
