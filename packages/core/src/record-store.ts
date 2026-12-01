/**
 * Querying, backfilling and verifying the record index (see records.ts).
 * A collection's index is used for queries only after its backfill has completed and been verified;
 * until then (and on storage without an index) queries scan the documents.
 *
 * Every step is sized for D1's 50-queries-per-request limit (Workers Free): documents are read and index rows
 * written in batches, and verification counts rows in the database instead of reading documents.
 */
import { getCollection, isListed, listCollections, queryMetas, recordMetaFor, type RecordMeta, type RecordQuery } from "./records";
import { atomicUpdate, getKV, readJsonDoc, readJsonDocs, readJsonDocsByPrefix, scanJsonDocs, writeJsonDoc } from "./storage";

const STATE_KEY = "records-index.json";
/** 2 = deletion markers and unreadable records keep a hidden row (3.6.2). Older indexes are rebuilt. */
const INDEX_VERSION = 2;
type IndexState = { version?: number; ready: Record<string, string>; cursors: Record<string, string> };

async function state(): Promise<IndexState> {
  const s = await readJsonDoc<Partial<IndexState>>(STATE_KEY, {});
  if (s.version !== INDEX_VERSION) return { version: INDEX_VERSION, ready: {}, cursors: {} };
  return { version: INDEX_VERSION, ready: s.ready ?? {}, cursors: s.cursors ?? {} };
}
/** True when the stored index predates the current format (it is then rebuilt from the documents). */
export async function indexOutdated(): Promise<boolean> {
  const s = await readJsonDoc<Partial<IndexState> | null>(STATE_KEY, null);
  return !!s && s.version !== INDEX_VERSION;
}

export type RecordPage<T> = { items: T[]; next?: string; source: "index" | "scan" };

/** Does this stored record still satisfy the query? (The document is the truth; the index row may lag.) */
function stillMatches(meta: RecordMeta | undefined, q: RecordQuery): boolean {
  return !!meta && meta.collection === q.collection && isListed(meta)
    && (q.ref === undefined || meta.ref === q.ref)
    && (q.status === undefined || meta.status === q.status)
    && (q.from === undefined || meta.at >= q.from)
    && (q.to === undefined || meta.at < q.to);
}

export async function queryRecords<T>(q: RecordQuery): Promise<RecordPage<T>> {
  const def = getCollection(q.collection);
  if (!def) throw new Error(`Unknown record collection: ${q.collection}`);
  const store = await getKV();
  if (store?.records && (await state()).ready[q.collection]) {
    try {
      const { keys, next } = await store.records.query(q);
      const values = await readJsonDocs<T | null>(keys);
      const items: T[] = [];
      const stale: RecordMeta[] = [];
      const gone: string[] = [];
      for (const key of keys) {
        const value = values.get(key);
        // Re-check against the document itself: a record unpublished or deleted a moment ago is never served
        // from a lagging index row. The row is repaired on the way.
        if (value === undefined) { gone.push(key); continue; }
        const meta = recordMetaFor(key, value);
        if (value === null || !stillMatches(meta, q)) { if (meta) stale.push(meta); continue; }
        items.push(value);
      }
      if (stale.length) await store.records.upsertMany(stale).catch(() => {});
      if (gone.length) {
        const ops = gone.map((key) => ({ op: "unindex" as const, key }));
        await (store.writeBatch ? store.writeBatch(ops) : Promise.all(gone.map((k) => store.records!.remove(k)))).catch(() => {});
      }
      return { items, next, source: "index" };
    } catch (e) {
      console.error("[edgepress] record index query failed; scanning instead", e instanceof Error ? e.message : e);
    }
  }
  const docs = await readJsonDocsByPrefix<T | null>(def.scanPrefix(q.ref));
  const byKey = new Map<string, T>();
  const metas: RecordMeta[] = [];
  for (const { key, value } of docs) {
    const meta = recordMetaFor(key, value);
    if (!meta || meta.collection !== q.collection) continue;
    metas.push(meta);
    if (value !== null) byKey.set(key, value as T);
  }
  const { keys, next } = queryMetas(metas, q);
  return { items: keys.map(k => byKey.get(k)!), next, source: "scan" };
}

/** Every record of a collection (all pages), newest first. */
export async function allRecords<T>(collection: string, q: Omit<RecordQuery, "collection" | "cursor" | "limit"> = {}): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | undefined;
  do {
    const page = await queryRecords<T>({ ...q, collection, cursor, limit: 500 });
    out.push(...page.items);
    cursor = page.next;
  } while (cursor);
  return out;
}

/**
 * Indexes up to `budget` documents of a collection, resuming from the saved cursor (about 4 queries).
 * When the scan reaches the end it verifies the counts and marks the collection ready.
 */
export async function backfillCollection(name: string, budget = 200): Promise<{ done: boolean; indexed: number; verified?: boolean }> {
  const def = getCollection(name);
  const store = await getKV();
  if (!def || !store?.records) return { done: true, indexed: 0 };
  const s = await state();
  if (s.ready[name]) return { done: true, indexed: 0 };
  const cursor = s.cursors[name] ?? "";
  const docs = await scanJsonDocs<unknown>(def.scanPrefix(), cursor, budget);
  const metas = docs.map(({ key, value }) => recordMetaFor(key, value)).filter((m): m is RecordMeta => !!m && m.collection === name);
  await store.records.upsertMany(metas);
  if (docs.length === budget) {
    s.cursors[name] = docs[docs.length - 1].key;
    await writeJsonDoc(STATE_KEY, s);
    return { done: false, indexed: metas.length };
  }
  const v = await verifyCollection(name);
  const fresh = await state();
  if (v.ok) { fresh.ready[name] = new Date().toISOString(); delete fresh.cursors[name]; }
  else { await store.records.clear(name); delete fresh.cursors[name]; }
  await writeJsonDoc(STATE_KEY, fresh);
  return { done: v.ok, indexed: metas.length, verified: v.ok };
}

/** Compares the number of stored documents with the number of index rows: two counting queries. */
export async function verifyCollection(name: string): Promise<{ ok: boolean; docs: number; indexed: number }> {
  const def = getCollection(name);
  const store = await getKV();
  if (!def || !store?.records) return { ok: true, docs: 0, indexed: 0 };
  const [docs, indexed] = await Promise.all([store.records.countDocs(def.globs), store.records.count(name)]);
  return { ok: docs === indexed, docs, indexed };
}

/** Drops a collection's index and starts a fresh backfill (queries scan until it completes). */
export async function resetCollectionIndex(name: string): Promise<void> {
  const store = await getKV();
  const s = await state();
  delete s.ready[name];
  delete s.cursors[name];
  await writeJsonDoc(STATE_KEY, s);
  await store?.records?.clear(name);
}

export async function indexStatus(): Promise<{ supported: boolean; collections: { name: string; ready: string | null; inProgress: boolean }[] }> {
  const store = await getKV();
  const s = await state();
  return {
    supported: !!store?.records,
    collections: listCollections().map(c => ({ name: c.name, ready: s.ready[c.name] ?? null, inProgress: !!s.cursors[c.name] })),
  };
}

/** After a restore the documents have changed wholesale: rebuild every index. */
export async function resetAllIndexes(): Promise<void> {
  const store = await getKV();
  await writeJsonDoc(STATE_KEY, { version: INDEX_VERSION, ready: {}, cursors: {} });
  for (const c of listCollections()) await store?.records?.clear(c.name);
}

// ─── Unique claims (no double booking) ────────────────────
const claimsDoc = (scope: string) => `claims-${scope}.json`;

/** Claims every key for `owner`, all or nothing. Database storage uses a unique table; the filesystem uses a
 *  locked document; eventually consistent KV cannot claim (atomicUpdate throws). */
export async function claimKeys(scope: string, keys: string[], owner: string): Promise<boolean> {
  if (!/^[a-z0-9-]{1,40}$/.test(scope)) throw new Error("Invalid claim scope");
  const store = await getKV();
  if (store?.records) return store.records.claimMany(scope, keys, owner);
  return atomicUpdate<Record<string, string>, boolean>(claimsDoc(scope), {}, map => {
    if (keys.some(k => map[k] && map[k] !== owner)) return { result: false };
    const next = { ...map };
    for (const k of keys) next[k] = owner;
    return { next, result: true };
  });
}
/** Records claims for many owners at once without checking them (bookings that were already conflict-free:
 *  restored or migrated). One query on D1. */
export async function claimRows(scope: string, rows: { key: string; owner: string }[]): Promise<void> {
  if (!rows.length) return;
  const store = await getKV();
  if (store?.records) return store.records.claimAll(scope, rows);
  await atomicUpdate<Record<string, string>, null>(claimsDoc(scope), {}, map => {
    const next = { ...map };
    for (const r of rows) if (!next[r.key]) next[r.key] = r.owner;
    return { next, result: null };
  });
}
export async function releaseClaims(scope: string, owner: string): Promise<void> {
  const store = await getKV();
  if (store?.records) return store.records.releaseOwner(scope, owner);
  await atomicUpdate<Record<string, string>, null>(claimsDoc(scope), {}, map => {
    if (!Object.values(map).includes(owner)) return { result: null };
    return { next: Object.fromEntries(Object.entries(map).filter(([, o]) => o !== owner)), result: null };
  });
}
