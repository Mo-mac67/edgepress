import { beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

beforeAll(() => {
  process.env.EDGEPRESS_STORAGE = "fs";
  process.env.EDGEPRESS_MEDIA = "fs";
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "ep-301-"));
  process.env.ADMIN_SECRET = "a".repeat(48);
  process.env.EDGEPRESS_BACKUP_SECRET = "b".repeat(48);
});

describe("3.0.1 backup and purge guarantees", () => {
  it("a sealed full export restores into an empty site", async () => {
    const { writeJsonDoc, readJsonDoc, deleteJsonDoc } = await import("@/lib/storage");
    const { exportFull, importAll } = await import("@/lib/backup");
    const { sealBackup, openBackup } = await import("@/lib/security");
    await writeJsonDoc("restore-probe.json", { hello: "world" });
    const sealed = JSON.parse(JSON.stringify(sealBackup(await exportFull())));
    await deleteJsonDoc("restore-probe.json");
    expect(await readJsonDoc("restore-probe.json", null)).toBeNull();
    const { restored } = await importAll(openBackup(sealed));
    expect(restored).toBeGreaterThan(0);
    expect(await readJsonDoc("restore-probe.json", null)).toEqual({ hello: "world" });
  });

  it("a failed delete stays queued and a later purge finishes it", async () => {
    const media = await import("@/lib/media-r2");
    const { purgeMedia } = await import("@/lib/forms-store");
    const spy = vi.spyOn(media, "deleteMediaBlob").mockRejectedValueOnce(new Error("storage down"));
    const first = await purgeMedia(["form-uploads/x/a.png"]);
    expect(first).toEqual({ deleted: 0, queued: 1 });
    spy.mockResolvedValue(undefined);
    const second = await purgeMedia([]);
    expect(second).toEqual({ deleted: 1, queued: 0 });
    spy.mockRestore();
  });
});
