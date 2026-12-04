import { beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

beforeAll(() => {
  process.env.EDGEPRESS_STORAGE = "fs";
  process.env.EDGEPRESS_MEDIA = "fs";
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "ep-health-"));
});

describe("health endpoint and backup retention", () => {
  it("reports version and storage status without data", async () => {
    const { GET } = await import("@/app/api/health/route");
    const res = await GET();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ ok: true, storage: "ok" });
    expect(body.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(Object.keys(body).sort()).toEqual(["media", "ok", "storage", "time", "version"]);
  });
  it("lists archives under the backups prefix so the oldest can be pruned", async () => {
    const { putMedia, listMediaKeys } = await import("@/lib/media-r2");
    for (const d of ["2026-11-01", "2026-11-02", "2026-11-03"]) await putMedia(`backups/edgepress-${d}T03-17-00-x.json`, new Uint8Array([1]), "application/json");
    const keys = (await listMediaKeys("backups/edgepress-")).sort();
    expect(keys).toHaveLength(3);
    expect(keys[0]).toContain("2026-11-01");
  });
});
