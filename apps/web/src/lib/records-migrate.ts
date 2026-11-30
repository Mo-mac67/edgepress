import "server-only";
import { migrateAppendLogAggregate } from "./append-log";
import { getForms } from "./forms-store";
import { migrateEntryAggregates } from "./content-store";
import { migrateBookings } from "./booking-store";
import { backfillCollection, indexStatus, resetCollectionIndex, verifyCollection } from "@edgepress/core/record-store";
import { listCollections } from "@edgepress/core/records";

export type MigrationReport = { moved: number; indexed: number; done: boolean; steps: string[] };

/**
 * One bounded, resumable step of the 3.3 data migration, run every 15 minutes by the scheduler and on demand
 * from Administration › Data. Order: move aggregates to one document per record, then build and verify the
 * index. Every step is idempotent, so an interrupted run simply continues next time.
 */
export async function runRecordMigrations(budget = 300): Promise<MigrationReport> {
  const steps: string[] = [];
  let moved = 0, indexed = 0, done = true;
  const left = () => Math.max(0, budget - moved - indexed);
  const move = async (label: string, fn: (b: number) => Promise<{ moved: number; done: boolean }>) => {
    if (!left()) { done = false; return; }
    const r = await fn(left());
    moved += r.moved;
    if (r.moved) steps.push(`${label}: moved ${r.moved}`);
    if (!r.done) done = false;
  };
  await move("leads", b => migrateAppendLogAggregate("leads.json", "lead-item-", b));
  await move("orders", b => migrateAppendLogAggregate("orders.json", "order-item-", b));
  for (const f of await getForms()) await move(`form ${f.slug}`, b => migrateAppendLogAggregate(`form-submissions-${f.slug}.json`, `form-sub-${f.slug}-item-`, b));
  await move("entries", migrateEntryAggregates);
  await move("bookings", migrateBookings);
  if (done) {
    for (const c of listCollections()) {
      if (!left()) { done = false; break; }
      const r = await backfillCollection(c.name, left());
      indexed += r.indexed;
      if (r.indexed) steps.push(`index ${c.name}: ${r.indexed}`);
      if (!r.done) done = false;
    }
  }
  return { moved, indexed, done, steps };
}

export async function dataStatus() {
  const status = await indexStatus();
  const checks = status.supported
    ? await Promise.all(status.collections.map(async c => ({ ...c, ...(await verifyCollection(c.name)) })))
    : status.collections.map(c => ({ ...c, ok: true, docs: 0, indexed: 0 }));
  return { supported: status.supported, collections: checks };
}

export async function rebuildIndex(collection?: string): Promise<void> {
  for (const c of listCollections()) if (!collection || c.name === collection) await resetCollectionIndex(c.name);
}
