import "server-only";
import { migrateAppendLogAggregate } from "./append-log";
import { getForms } from "./forms-store";
import { migrateEntryAggregates } from "./content-store";
import { migrateBookings } from "./booking-store";
import { backfillCollection, indexStatus, resetCollectionIndex, verifyCollection } from "@edgepress/core/record-store";
import { readJsonDoc, writeJsonDoc } from "./storage";
import { listCollections } from "@edgepress/core/records";

/** idle: nothing was left to do (the run cost a couple of queries). */
export type MigrationReport = { moved: number; indexed: number; done: boolean; idle: boolean; steps: string[] };

const STATE_KEY = "records-migration.json";
type MigrationState = { done?: Record<string, string> };
/** Steps per run: each costs at most about 8 database queries, so a run stays well inside D1's limit of 50
 *  queries per request on the Workers Free plan. */
const UNITS_PER_RUN = 4;

/**
 * One bounded, resumable step of the 3.3 data migration, run every 15 minutes by the scheduler and on demand
 * from Administration › Data. Order: move aggregates to one document per record, then build and verify the
 * index. Every step is idempotent, so an interrupted run simply continues next time. Once everything is done
 * a run costs two queries.
 */
export async function runRecordMigrations(budget = 200): Promise<MigrationReport> {
  const steps: string[] = [];
  let moved = 0, indexed = 0, units = 0;
  const st = await readJsonDoc<MigrationState>(STATE_KEY, {});
  const finished = { ...(st.done ?? {}) };
  const markDone = async (name: string) => { finished[name] = new Date().toISOString(); await writeJsonDoc(STATE_KEY, { done: finished }); };

  const forms = finished.forms ? [] : await getForms();
  const moves: [string, (b: number) => Promise<{ moved: number; done: boolean }>][] = [
    ["leads", b => migrateAppendLogAggregate("leads.json", "lead-item-", b)],
    ["orders", b => migrateAppendLogAggregate("orders.json", "order-item-", b)],
    ...forms.map(f => [`form:${f.slug}`, (b: number) => migrateAppendLogAggregate(`form-submissions-${f.slug}.json`, `form-sub-${f.slug}-item-`, b)] as [string, (b: number) => Promise<{ moved: number; done: boolean }>]),
    ["entries", migrateEntryAggregates],
    ["bookings", migrateBookings],
  ];
  let allMoved = true;
  for (const [name, fn] of moves) {
    if (finished[name]) continue;
    if (units >= UNITS_PER_RUN) { allMoved = false; break; }
    units++;
    const r = await fn(budget);
    moved += r.moved;
    if (r.moved) steps.push(`${name}: moved ${r.moved}`);
    if (r.done) await markDone(name);
    else { allMoved = false; break; }
  }
  if (allMoved && !finished.forms) await markDone("forms");

  let done = allMoved;
  if (allMoved) {
    const status = await indexStatus();
    for (const c of status.collections) {
      if (!status.supported || c.ready) continue;
      if (units >= UNITS_PER_RUN) { done = false; break; }
      units++;
      const r = await backfillCollection(c.name, budget);
      indexed += r.indexed;
      if (r.indexed) steps.push(`index ${c.name}: ${r.indexed}`);
      if (!r.done) { done = false; break; }
    }
  }
  return { moved, indexed, done, idle: units === 0, steps };
}

/** After a restore of an older backup, the aggregates may be back: run the moves again. */
export async function resetRecordMigrations(): Promise<void> {
  await writeJsonDoc(STATE_KEY, { done: {} });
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
