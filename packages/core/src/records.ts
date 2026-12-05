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

/** One write in a transactional batch: a document and the index row that describes it change together. */
export type WriteOp =
  | { op: "put"; key: string; value: string }
  | { op: "delete"; key: string }
  | { op: "index"; meta: RecordMeta }
  | { op: "unindex"; key: string }
  /** Removes every document whose key starts with `prefix` (the pieces of a large document). */
  | { op: "deletePrefix"; prefix: string };

export type RecordIndex = {
  upsert(meta: RecordMeta): Promise<void>;
  /** Many index rows in one database round trip. */
  upsertMany(metas: RecordMeta[]): Promise<void>;
  remove(key: string): Promise<void>;
  /** Documents whose keys match any of these globs (`*` = any text), counted in the database. */
  countDocs(globs: string[]): Promise<number>;
  /** Inserts claims without checking them (restore and migration of bookings that were already conflict-free). */
  claimAll(scope: string, rows: { key: string; owner: string }[]): Promise<void>;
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
  /** Index fields from the decoded value; null when they cannot be read (the record is then kept out of lists). */
  fields(value: unknown): { at: string; status?: string | null } | null;
  /** Globs matching every document key of the collection (for counting in the database). */
  globs: string[];
};

/** Index rows that never appear in lists: deletion markers and records without the fields lists need.
 *  Keeping a row for them makes "documents counted" equal "rows indexed", which is how an index is verified. */
export const HIDDEN_STATUSES = ["__deleted__", "__invalid__"] as const;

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

/** Index row for a stored document, or undefined when the key isn't a record. Deletion markers (`null`) and
 *  unreadable records get a hidden row (see HIDDEN_STATUSES). */
export function recordMetaFor(key: string, value: unknown): RecordMeta | undefined {
  for (const c of collections.values()) {
    const m = c.match(key);
    if (!m) continue;
    const base = { key, collection: c.name, id: m.id, ref: m.ref ?? null };
    if (value === null || value === undefined) return { ...base, at: "0000", status: "__deleted__" };
    const f = c.fields(value);
    if (!f?.at) return { ...base, at: "0000", status: "__invalid__" };
    return { ...base, at: f.at, status: f.status ?? null };
  }
  return undefined;
}
export const isListed = (m: Pick<RecordMeta, "status">) => !HIDDEN_STATUSES.includes(m.status as (typeof HIDDEN_STATUSES)[number]);

/** Index operations that accompany writing `value` at `key` (empty when the key isn't a record). */
export function indexOpsFor(key: string, value: unknown): WriteOp[] {
  const meta = recordMetaFor(key, value);
  return meta ? [{ op: "index", meta }] : [];
}
export function unindexOpsFor(key: string): WriteOp[] {
  return recordMetaFor(key, null) ? [{ op: "unindex", key }] : [];
}

/** Fallback for stores without transactional batches: index after the write; a failure is repaired by verify. */
export async function indexWrite(store: KVNamespace | null, key: string, value: unknown): Promise<void> {
  if (!store?.records) return;
  const meta = recordMetaFor(key, value);
  if (!meta) return;
  try { await store.records.upsert(meta); } catch (e) { console.error("[edgepress] record index update failed", key, e instanceof Error ? e.message : e); }
}
export async function indexDelete(store: KVNamespace | null, key: string): Promise<void> {
  if (!store?.records || !recordMetaFor(key, null)) return;
  try { await store.records.remove(key); } catch (e) { console.error("[edgepress] record index delete failed", key, e instanceof Error ? e.message : e); }
}

/** GLOB → SQL LIKE (PostgreSQL), escaping LIKE's own wildcards. */
export function globToLike(glob: string): string {
  return glob.replace(/[\\%_]/g, (c) => "\\" + c).replace(/\*/g, "%");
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
    .filter(m => m.collection === q.collection && isListed(m)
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
  // Deletion markers and unreadable records keep an index row (for verification) but are never listed.
  const where = [`collection = ${p(1)}`, `(status IS NULL OR status NOT IN ('__deleted__','__invalid__'))`];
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

const UPSERT_INDEX_SQL = "INSERT INTO edgepress_records(key,collection,id,ref,status,at) VALUES(?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET collection=excluded.collection,id=excluded.id,ref=excluded.ref,status=excluded.status,at=excluded.at";

/** Key range [lo, hi) holding exactly the keys that start with `prefix` (binary order, as SQLite compares the
 *  primary key), so a prefix lookup walks the index instead of reading the whole table. */
export function prefixRange(prefix: string): [string, string] {
  if (!prefix) return ["", "\uffff"];
  return [prefix, prefix.slice(0, -1) + String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1)];
}

/** SQLite-dialect statement (D1 and node:sqlite) for one write op. `docs` is the documents table. */
export function sqliteStatement(o: WriteOp, docs = "edgepress_docs"): { sql: string; args: (string | null)[] } {
  switch (o.op) {
    case "put": return { sql: `INSERT INTO ${docs}(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, args: [o.key, o.value] };
    case "delete": return { sql: `DELETE FROM ${docs} WHERE key=?`, args: [o.key] };
    case "index": return { sql: UPSERT_INDEX_SQL, args: [o.meta.key, o.meta.collection, o.meta.id, o.meta.ref ?? null, o.meta.status ?? null, o.meta.at] };
    case "unindex": return { sql: "DELETE FROM edgepress_records WHERE key=?", args: [o.key] };
    case "deletePrefix": { const [lo, hi] = prefixRange(o.prefix); return { sql: `DELETE FROM ${docs} WHERE key >= ? AND key < ?`, args: [lo, hi] }; }
  }
}
/** Same for PostgreSQL ($n placeholders, the docs table is edgepress_docs too). */
export function postgresStatement(o: WriteOp): { sql: string; args: (string | null)[] } {
  const s = sqliteStatement(o);
  let i = 0;
  if (o.op === "deletePrefix") return { sql: "DELETE FROM edgepress_docs WHERE left(key, length($1)) = $1", args: [o.prefix] };
  return { sql: s.sql.replace(/\?/g, () => `$${++i}`).replace(/excluded\./g, "EXCLUDED."), args: s.args };
}
export const COUNT_GLOB_SQL = (n: number, docs = "edgepress_docs") => `SELECT COUNT(*) AS n FROM ${docs} WHERE ${Array.from({ length: n }, () => "key GLOB ?").join(" OR ")}`;
