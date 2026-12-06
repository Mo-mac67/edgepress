import { beforeAll, describe, expect, it, vi } from "vitest";
import { join } from "node:path";
import { FakeD1 } from "../helpers/fake-d1";

// D1 allows 50 queries per request on the Workers Free plan; a batch counts as one. Every request path the
// record model touches must stay well inside that, whatever the data size.
const LIMIT = 40;
vi.setConfig({ testTimeout: 120_000 });

const d1 = new FakeD1(join(__dirname, "../../migrations"));
process.env.EDGEPRESS_STORAGE = "d1";

import { setPlatformEnvSource } from "@edgepress/core/platform";
import { readJsonDoc, writeJsonDoc } from "@/lib/storage";
import { queryRecords } from "@edgepress/core/record-store";
import { dataStatus, runRecordMigrations } from "@/lib/records-migrate";
import { createEntry, getEntries, pageEntries, saveContentType, updateEntry } from "@/lib/content-store";
import { createBooking, getBookings, saveBookingConfig } from "@/lib/booking-store";

async function measure<T>(fn: () => Promise<T>): Promise<{ result: T; queries: number }> {
  const before = d1.queries;
  const result = await fn();
  return { result, queries: d1.queries - before };
}
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  setPlatformEnvSource(() => ({ APP_DB: d1 }));
  // A site from before 3.3, with a lot of data in the old one-document-per-collection format.
  await writeJsonDoc("leads.json", Array.from({ length: 1200 }, (_, i) => ({ id: `lead${i}`, name: `Lead ${i}`, createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(), status: "new" })));
  await saveContentType({ name: "Books", slug: "books", fields: [{ key: "title", label: "Title", type: "text" }] });
  await writeJsonDoc("content-entries-books.json", Array.from({ length: 1500 }, (_, i) => ({
    id: `b${i}`, type: "books", slug: `book-${i}`, status: i % 3 ? "published" : "draft", data: { title: `Book ${i}` },
    createdAt: "2026-01-01T00:00:00Z", updatedAt: new Date(Date.UTC(2026, 0, 2, 0, 0, i)).toISOString(),
  })));
  await writeJsonDoc("bookings-v23.json", Array.from({ length: 300 }, (_, i) => ({
    id: `old${i}`, slot: `${day(-30 + (i % 60))}T${String(9 + (i % 8)).padStart(2, "0")}:00`, name: `Guest ${i}`, email: `g${i}@example.com`,
    status: "confirmed", createdAt: "2026-01-01T00:00:00Z", duration: 30, buffer: 0,
  })));
});

describe("D1 query budget (50 per request on Workers Free)", () => {
  it("migrates a large pre-3.3 site in bounded steps", async () => {
    let done = false, runs = 0, worst = 0;
    while (!done && runs < 80) {
      const { result, queries } = await measure(() => runRecordMigrations());
      worst = Math.max(worst, queries);
      done = result.done;
      runs++;
    }
    console.info("[d1-budget] migration runs", runs, "worst", worst);
    expect(done).toBe(true);
    expect(worst).toBeLessThanOrEqual(LIMIT);
    const idle = await measure(() => runRecordMigrations());
    expect(idle.queries).toBeLessThanOrEqual(3); // a finished migration costs almost nothing per cron run
    const status = await dataStatus();
    expect(status.collections.every((c) => !c.ready || c.ok)).toBe(true);
    expect(status.collections.find((c) => c.name === "entries")).toMatchObject({ docs: 1500, indexed: 1500 });
  });

  it("serves a page of records in a few queries", async () => {
    const { result, queries } = await measure(() => queryRecords({ collection: "entries", ref: "books", status: "published", limit: 100 }));
    expect(result.source).toBe("index");
    expect(result.items).toHaveLength(100);
    expect(queries).toBeLessThanOrEqual(4);
    const api = await measure(() => pageEntries("books", { status: "published", limit: 500 }));
    expect(api.result.entries).toHaveLength(500);
    expect(api.queries).toBeLessThanOrEqual(6);
  });

  it("lists every booking and takes a new one inside the budget", async () => {
    const all = await measure(() => getBookings());
    expect(all.result).toHaveLength(300);
    expect(all.queries).toBeLessThanOrEqual(6);
    await saveBookingConfig({ enabled: true, slotMinutes: 30, timeZone: "UTC", services: [{ id: "long", name: "Long", duration: 240, price: 0 }] });
    const date = day(70 + ((8 - new Date(Date.now() + 70 * 86_400_000).getUTCDay()) % 7)); // a Monday, far from seeded bookings
    const made = await measure(() => createBooking({ date, time: "09:00", name: "Guest new", email: "new@example.com", serviceId: "long" }));
    expect("error" in made.result).toBe(false);
    console.info("[d1-budget] list", all.queries, "book", made.queries);
    expect(made.queries).toBeLessThanOrEqual(15);
  });

  it("reports data health cheaply", async () => {
    const { queries } = await measure(() => dataStatus());
    expect(queries).toBeLessThanOrEqual(15);
  });
});

describe("index consistency", () => {
  it("never serves a record the document no longer matches", async () => {
    const e = await createEntry("books", { slug: "leak-test", status: "published", data: { title: "Leak" } });
    if ("error" in e) throw new Error(e.error);
    // Simulate an index row that lagged behind: change the document behind the index's back.
    const raw = JSON.parse((d1.db.prepare("SELECT value FROM edgepress_docs WHERE key=?").get(`centry.books.${e.id}.json`) as { value: string }).value);
    d1.db.prepare("UPDATE edgepress_docs SET value=? WHERE key=?").run(JSON.stringify({ ...raw, status: "draft" }), `centry.books.${e.id}.json`);
    const page = await pageEntries("books", { status: "published", limit: 500, cursor: undefined });
    const all: string[] = page.entries.map((x) => x.id);
    let next = page.next;
    while (next) { const p = await pageEntries("books", { status: "published", limit: 500, cursor: next }); all.push(...p.entries.map((x) => x.id)); next = p.next; }
    expect(all).not.toContain(e.id);
    // …and the row was repaired.
    expect((d1.db.prepare("SELECT status FROM edgepress_records WHERE key=?").get(`centry.books.${e.id}.json`) as { status: string }).status).toBe("draft");
  });

  it("writes a document and its index row together, or neither", async () => {
    const e = await createEntry("books", { slug: "atomic", status: "draft", data: { title: "A" } });
    if ("error" in e) throw new Error(e.error);
    d1.db.exec("ALTER TABLE edgepress_records RENAME TO edgepress_records_off");
    await expect(updateEntry("books", e.id, { status: "published" })).rejects.toThrow();
    d1.db.exec("ALTER TABLE edgepress_records_off RENAME TO edgepress_records");
    expect((await readJsonDoc<{ status: string }>(`centry.books.${e.id}.json`, { status: "?" })).status).toBe("draft");
    expect((await getEntries("books")).find((x) => x.id === e.id)?.status).toBe("draft");
  });

  it("restores a large redacted backup inside the budget (4.1)", async () => {
    const { exportRedacted, importAll } = await import("@/lib/backup");
    for (let i = 0; i < 400; i++) await writeJsonDoc(`restore-test-${i}.json`, { n: i, apiKey: i % 50 ? undefined : `secret-${i}` });
    const backup = await exportRedacted();
    const { queries, result } = await measure(() => importAll(backup));
    console.info("[d1-budget] redacted restore of", result.restored, "documents:", queries, "queries");
    expect(result.restored).toBeGreaterThan(400);
    expect(queries).toBeLessThanOrEqual(LIMIT);
    expect((await readJsonDoc<{ apiKey?: string }>("restore-test-0.json", {})).apiKey).toBe("secret-0"); // put back
  });
});
