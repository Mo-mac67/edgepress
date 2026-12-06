import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// SQLite on Windows CI runners is slow (each write is synced to disk); these tests write a few hundred rows.
vi.setConfig({ testTimeout: 60_000 });
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

beforeAll(() => {
  process.env.EDGEPRESS_STORAGE = "sqlite";
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "ep-records-"));
});

import { appendLogItem, migrateAppendLogAggregate, readAppendLog } from "@/lib/append-log";
import { writeJsonDoc, readJsonDoc } from "@/lib/storage";
import { backfillCollection, claimKeys, queryRecords, releaseClaims, verifyCollection, allRecords } from "@edgepress/core/record-store";
import { closeSqliteKV } from "@edgepress/core/sqlite-kv";
import { exportAll, importAll } from "@/lib/backup";
import { runRecordMigrations } from "@/lib/records-migrate";

type Lead = { id: string; createdAt: string; status: string; name: string };
const lead = (i: number, status = "new"): Lead => ({ id: `l${String(i).padStart(3, "0")}`, createdAt: `2030-01-01T00:${String(i % 60).padStart(2, "0")}:${String(i).padStart(2, "0").slice(-2)}Z`, status, name: `n${i}` });

afterAll(() => closeSqliteKV());

describe("record index on SQLite", () => {
  it("moves a pre-3.3 aggregate into one document per record, keeps a rollback copy", async () => {
    await writeJsonDoc("leads.json", [lead(1), lead(2), lead(3)]);
    await appendLogItem("lead-item-", "l002", null); // deletion marker wins over the aggregate
    let r = await migrateAppendLogAggregate("leads.json", "lead-item-", 1);
    expect(r).toEqual({ moved: 1, done: false });
    r = await migrateAppendLogAggregate("leads.json", "lead-item-", 10);
    expect(r.done).toBe(true);
    expect(await readJsonDoc("leads.json", null)).toBeNull();
    expect((await readJsonDoc<Lead[]>("leads.pre33.json", [])).length).toBe(3);
    expect((await readAppendLog<Lead>("leads.json", "lead-item-")).map(l => l.id).sort()).toEqual(["l001", "l003"]);
  });

  it("scans until the backfill is verified, then serves pages from the index", async () => {
    for (let i = 4; i <= 60; i++) await appendLogItem("lead-item-", lead(i).id, lead(i, i % 2 ? "won" : "new"));
    expect((await queryRecords<Lead>({ collection: "leads", limit: 5 })).source).toBe("scan");
    let done = false;
    for (let i = 0; i < 20 && !done; i++) done = (await backfillCollection("leads", 10)).done;
    expect(done).toBe(true);
    expect(await verifyCollection("leads")).toMatchObject({ ok: true, docs: 59 });
    const first = await queryRecords<Lead>({ collection: "leads", limit: 10 });
    expect(first.source).toBe("index");
    expect(first.items).toHaveLength(10);
    const seen = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await queryRecords<Lead>({ collection: "leads", limit: 7, cursor });
      for (const l of page.items) { expect(seen.has(l.id)).toBe(false); seen.add(l.id); }
      cursor = page.next;
    } while (cursor);
    expect(seen.size).toBe(59);
    const won = await allRecords<Lead>("leads", { status: "won" });
    expect(won.every(l => l.status === "won")).toBe(true);
    // New writes and deletions keep the index current.
    await appendLogItem("lead-item-", "l999", lead(999));
    await appendLogItem("lead-item-", "l004", null);
    // The deletion marker keeps a hidden row, so stored documents and index rows still match (60 = 59 + marker).
    expect(await verifyCollection("leads")).toMatchObject({ ok: true, docs: 60, indexed: 60 });
    expect((await allRecords<Lead>("leads")).some(l => l.id === "l004")).toBe(false);
  });

  it("claims are all-or-nothing", async () => {
    expect(await claimKeys("booking", ["a|1", "a|2"], "x")).toBe(true);
    expect(await claimKeys("booking", ["a|2", "a|3"], "y")).toBe(false);
    expect(await claimKeys("booking", ["a|3"], "z")).toBe(true); // y's partial claim was rolled back
    await releaseClaims("booking", "x");
    expect(await claimKeys("booking", ["a|1", "a|2"], "y")).toBe(true);
  });

  it("restores a backup into an empty site and rebuilds the index", async () => {
    const backup = await exportAll();
    closeSqliteKV();
    process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "ep-restore-"));
    expect((await queryRecords<Lead>({ collection: "leads" })).items).toHaveLength(0);
    await importAll(JSON.parse(JSON.stringify(backup)));
    expect((await queryRecords<Lead>({ collection: "leads", limit: 500 })).source).toBe("scan");
    for (let i = 0; i < 10; i++) if ((await runRecordMigrations(500)).done) break;
    const page = await queryRecords<Lead>({ collection: "leads", limit: 500 });
    expect(page.source).toBe("index");
    expect(page.items).toHaveLength(59);
  });
});
