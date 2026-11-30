/**
 * Querying, backfilling and verifying the record index (see records.ts).
 * A collection's index is used for queries only after its backfill has completed and been verified;
 * until then (and on storage without an index) queries scan the documents.
 */
import { getCollection, listCollections, queryMetas, recordMetaFor, type RecordMeta, type RecordQuery } from "./records";
import { atomicUpdate, getKV, listJsonDocs, readJsonDoc, readJsonDocsByPrefix, writeJsonDoc } from "./storage";

const STATE_KEY = "records-index.json";
type IndexState = { ready: Record<string, string>; cursors: Record<string, string> };

async function state(): Promise<IndexState> {
  const s = await readJsonDoc<Partial<IndexState>>(STATE_KEY, {});
  return { ready: s.ready ?? {}, cursors: s.cursors ?? {} };
}

export type RecordPage<T> = { items: T[]; next?: string; source: "index" | "scan" };

export async function queryRecords<T>(q: RecordQuery): Promise<RecordPage<T>> {
  const def = getCollection(q.collection);
  if (!def) throw new Error(`Unknown record collection: ${q.collection}`);
  const store = await getKV();
  if (store?.records && (await state()).ready[q.collection]) {
    try {
      const { keys, next } = await store.records.query(q);
      const values = await Promise.all(keys.map(k => readJsonDoc<T | null>(k, null)));
      return { items: values.filter((v): v is Awaited<T> => v !== null) as T[], next, source: "index" };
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
    byKey.set(key, value as T);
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

async function keysAfter(prefix: string, cursor: string, n: number): Promise<string[]> {
  return (await listJsonDocs(prefix)).filter(k => k.endsWith(".json") && k > cursor).sort().slice(0, n);
}

/**
 * Indexes up to `budget` documents of a collection, resuming from the saved cursor.
 * When the scan reaches the end it verifies the counts and marks the collection ready.
 */
export async function backfillCollection(name: string, budget = 200): Promise<{ done: boolean; indexed: number; verified?: boolean }> {
  const def = getCollection(name);
  const store = await getKV();
  if (!def || !store?.records) return { done: true, indexed: 0 };
  const s = await state();
  if (s.ready[name]) return { done: true, indexed: 0 };
  const cursor = s.cursors[name] ?? "";
  const keys = await keysAfter(def.scanPrefix(), cursor, budget);
  let indexed = 0;
  for (const key of keys) {
    const value = await readJsonDoc<unknown>(key, null);
    const meta = recordMetaFor(key, value);
    if (meta === undefined || (meta && meta.collection !== name)) continue;
    if (meta === null) await store.records.remove(key);
    else { await store.records.upsert(meta); indexed++; }
  }
  if (keys.length === budget) {
    s.cursors[name] = keys[keys.length - 1];
    await writeJsonDoc(STATE_KEY, s);
    return { done: false, indexed };
  }
  const v = await verifyCollection(name);
  const fresh = await state();
  if (v.ok) { fresh.ready[name] = new Date().toISOString(); delete fresh.cursors[name]; }
  else { await store.records.clear(name); delete fresh.cursors[name]; }
  await writeJsonDoc(STATE_KEY, fresh);
  return { done: v.ok, indexed, verified: v.ok };
}

/** Compares the number of live documents with the number of index rows. */
export async function verifyCollection(name: string): Promise<{ ok: boolean; docs: number; indexed: number }> {
  const def = getCollection(name);
  const store = await getKV();
  if (!def || !store?.records) return { ok: true, docs: 0, indexed: 0 };
  let docs = 0;
  for (const { key, value } of await readJsonDocsByPrefix<unknown>(def.scanPrefix())) {
    const meta = recordMetaFor(key, value);
    if (meta && meta.collection === name) docs++;
  }
  const indexed = await store.records.count(name);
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
  for (const c of listCollections()) await resetCollectionIndex(c.name);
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
export async function releaseClaims(scope: string, owner: string): Promise<void> {
  const store = await getKV();
  if (store?.records) return store.records.releaseOwner(scope, owner);
  await atomicUpdate<Record<string, string>, null>(claimsDoc(scope), {}, map => {
    if (!Object.values(map).includes(owner)) return { result: null };
    return { next: Object.fromEntries(Object.entries(map).filter(([, o]) => o !== owner)), result: null };
  });
}
