/**
 * Records: business data (entries, bookings, form submissions, orders, leads) stored one document per record,
 * with a queryable index on database adapters (D1, SQLite, PostgreSQL).
 *
 * The documents stay the source of truth, so backup and restore are unchanged and the index can always be
 * rebuilt from them. On key-value and filesystem storage there is no index: queries scan the collection's
 * prefix and filter in memory, which is fine at small-site sizes.
 */
import type { KVNamespace } from "./storage";

export type RecordMeta = { key: string; collection: string; id: string; at: string; status?: string | null; ref?: string | null };

export type RecordQuery = {
  collection: string;
  ref?: string;
  status?: string;
  /** inclusive ISO lower bound on `at` */
  from?: string;
  /** exclusive ISO upper bound on `at` */
  to?: string;
  order?: "asc" | "desc";
  limit?: number;
  /** opaque cursor from a previous page */
  cursor?: string;
};

export type RecordIndex = {
  upsert(meta: RecordMeta): Promise<void>;
  remove(key: string): Promise<void>;
  /** Keys of matching records, in order, plus the cursor for the next page. */
  query(q: RecordQuery): Promise<{ keys: string[]; next?: string }>;
  count(collection: string): Promise<number>;
  clear(collection: string): Promise<void>;
  /** Unique claim (for example a booking slot). True when this owner now holds it. */
  claim(scope: string, key: string, owner: string): Promise<boolean>;
  release(scope: string, key: string, owner: string): Promise<void>;
  claimOwner(scope: string, key: string): Promise<string | null>;
  /** Claims every key for `owner` in one step; on any conflict nothing stays claimed. */
  claimMany(scope: string, keys: string[], owner: string): Promise<boolean>;
  releaseOwner(scope: string, owner: string): Promise<void>;
};

export type CollectionDef = {
  name: string;
  /** Matches a document key; returns the record id and optional ref (for example the form slug). */
  match(key: string): { id: string; ref?: string } | null;
  /** Prefix that scans every document of this collection (optionally for one ref). */
  scanPrefix(ref?: string): string;
  /** Index fields from the decoded value; null when the value is a deletion marker. */
  fields(value: unknown): { at: string; status?: string | null } | null;
};

const collections = new Map<string, CollectionDef>();

export function defineCollection(def: CollectionDef): CollectionDef {
  collections.set(def.name, def);
  return def;
}
export function getCollection(name: string): CollectionDef | undefined {
  return collections.get(name);
}
export function listCollections(): CollectionDef[] {
  return [...collections.values()];
}

/** Index metadata for a document write, or `null` to remove it from the index, or undefined when the key isn't a record. */
export function recordMetaFor(key: string, value: unknown): RecordMeta | null | undefined {
  for (const c of collections.values()) {
    const m = c.match(key);
    if (!m) continue;
    const f = value === null || value === undefined ? null : c.fields(value);
    if (!f || !f.at) return null;
    return { key, collection: c.name, id: m.id, ref: m.ref ?? null, at: f.at, status: f.status ?? null };
  }
  return undefined;
}

export async function indexWrite(store: KVNamespace | null, key: string, value: unknown): Promise<void> {
  if (!store?.records) return;
  const meta = recordMetaFor(key, value);
  if (meta === undefined) return;
  // The index is derived data: a failure here must never fail the write itself. A verify run repairs it.
  try {
    if (meta === null) await store.records.remove(key);
    else await store.records.upsert(meta);
  } catch (e) {
    console.error("[edgepress] record index update failed", key, e instanceof Error ? e.message : e);
  }
}
export async function indexDelete(store: KVNamespace | null, key: string): Promise<void> {
  if (!store?.records || recordMetaFor(key, null) === undefined) return;
  try { await store.records.remove(key); } catch (e) { console.error("[edgepress] record index delete failed", key, e instanceof Error ? e.message : e); }
}

/** Cursor = "at~key": stable ordering even when several records share a timestamp. */
export function encodeCursor(at: string, key: string): string {
  return `${at}~${key}`;
}
export function decodeCursor(cursor?: string): { at: string; key: string } | null {
  if (!cursor) return null;
  const i = cursor.indexOf("~");
  if (i <= 0 || i === cursor.length - 1) return null;
  return { at: cursor.slice(0, i), key: cursor.slice(i + 1) };
}

export const clampLimit = (n?: number) => Math.max(1, Math.min(500, Math.floor(n ?? 50)));

/** In-memory query over metas (fallback for key-value/filesystem storage, and the reference behaviour for tests). */
export function queryMetas(all: RecordMeta[], q: RecordQuery): { keys: string[]; next?: string } {
  const desc = q.order !== "asc";
  const after = decodeCursor(q.cursor);
  const limit = clampLimit(q.limit);
  const rows = all
    .filter(m => m.collection === q.collection
      && (q.ref === undefined || m.ref === q.ref)
      && (q.status === undefined || m.status === q.status)
      && (q.from === undefined || m.at >= q.from)
      && (q.to === undefined || m.at < q.to))
    .sort((a, b) => (a.at === b.at ? a.key.localeCompare(b.key) : a.at.localeCompare(b.at)) * (desc ? -1 : 1))
    .filter(m => !after || (desc
      ? m.at < after.at || (m.at === after.at && m.key < after.key)
      : m.at > after.at || (m.at === after.at && m.key > after.key)));
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return { keys: page.map(m => m.key), next: rows.length > limit && last ? encodeCursor(last.at, last.key) : undefined };
}

/** SQL shared by D1 and SQLite (PostgreSQL uses the same shape with $n placeholders). */
export const RECORDS_SCHEMA = [
  "CREATE TABLE IF NOT EXISTS edgepress_records (key TEXT PRIMARY KEY, collection TEXT NOT NULL, id TEXT NOT NULL, ref TEXT, status TEXT, at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS edgepress_records_at ON edgepress_records (collection, at, key)",
  "CREATE INDEX IF NOT EXISTS edgepress_records_ref ON edgepress_records (collection, ref, at, key)",
  "CREATE INDEX IF NOT EXISTS edgepress_records_status ON edgepress_records (collection, status, at, key)",
  "CREATE TABLE IF NOT EXISTS edgepress_claims (scope TEXT NOT NULL, key TEXT NOT NULL, owner TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (scope, key))",
];

/** Builds the WHERE/ORDER part of an index query. `p(i)` renders the i-th placeholder. */
export function buildRecordQuery(q: RecordQuery, p: (i: number) => string): { sql: string; args: unknown[]; limit: number } {
  const args: unknown[] = [q.collection];
  const where = [`collection = ${p(1)}`];
  const add = (cond: (ph: string) => string, v: unknown) => { args.push(v); where.push(cond(p(args.length))); };
  if (q.ref !== undefined) add(ph => `ref = ${ph}`, q.ref);
  if (q.status !== undefined) add(ph => `status = ${ph}`, q.status);
  if (q.from !== undefined) add(ph => `at >= ${ph}`, q.from);
  if (q.to !== undefined) add(ph => `at < ${ph}`, q.to);
  const desc = q.order !== "asc";
  const after = decodeCursor(q.cursor);
  if (after) {
    args.push(after.at, after.at, after.key);
    const [a, b, c] = [p(args.length - 2), p(args.length - 1), p(args.length)];
    where.push(desc ? `(at < ${a} OR (at = ${b} AND key < ${c}))` : `(at > ${a} OR (at = ${b} AND key > ${c}))`);
  }
  const limit = clampLimit(q.limit);
  args.push(limit + 1);
  const dir = desc ? "DESC" : "ASC";
  return { sql: `SELECT key, at FROM edgepress_records WHERE ${where.join(" AND ")} ORDER BY at ${dir}, key ${dir} LIMIT ${p(args.length)}`, args, limit };
}

export function pageFromRows(rows: { key: string; at: string }[], limit: number): { keys: string[]; next?: string } {
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return { keys: page.map(r => r.key), next: rows.length > limit && last ? encodeCursor(last.at, last.key) : undefined };
}
