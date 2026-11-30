
/**
 * Storage adapter. Documents live in Cloudflare KV (binding APP_KV) by default;
 * with EDGEPRESS_STORAGE=fs (Docker/Node self-host) they live as JSON files
 * under DATA_DIR. Every store goes through readJsonDoc / writeJsonDoc so callers
 * never care which backend is active.
 */
import { decodeDocument, encodeDocument } from "./document-crypto";
import { getPlatformEnv } from "./platform";
import { indexDelete, indexWrite, type RecordIndex } from "./records";

export type KVNamespace = {
  get(key: string): Promise<string | null>;
  /** `expirationTtl` (seconds) is honored by Cloudflare KV; the sqlite/postgres
   *  adapters ignore it (single-node deployments use the in-memory limiter). */
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  putAll?(entries: ReadonlyArray<readonly [string, string]>): Promise<void>;
  scan?(prefix: string, cursor: string, limit: number): Promise<{ key: string; value: string }[]>;
  compareAndSwap?(key: string, expected: string | null, value: string): Promise<boolean>;
  list(options?: { prefix?: string; cursor?: string }): Promise<{ keys: { name: string }[]; list_complete: boolean; cursor?: string }>;
  /** Queryable record index (database adapters only). */
  records?: RecordIndex;
};

/** Returns the KV namespace when running on Cloudflare, else null (fs mode). */
export async function getKV(): Promise<KVNamespace | null> {
  return kv();
}

async function kv(): Promise<KVNamespace | null> {
  // Explicit filesystem mode skips the Cloudflare lookup entirely.
  if (process.env.EDGEPRESS_STORAGE === "fs") return null;
  if (process.env.EDGEPRESS_STORAGE === "d1") {
    const env = await getPlatformEnv();
    if (!env?.APP_DB) throw new Error("D1 storage requires APP_DB binding");
    const { d1KV } = await import("./d1-kv");
    return d1KV(env.APP_DB);
  }
  // SQLite self-host mode: dynamic import so the Workers bundle never loads it.
  // Falls back to the filesystem adapter if node:sqlite isn't available.
  if (process.env.EDGEPRESS_STORAGE === "sqlite") {
    try {
      const { sqliteKV } = await import("./sqlite-kv");
      return await sqliteKV();
    } catch (err) {
      throw err;
    }
  }
  // PostgreSQL self-host mode (needs `npm install pg` + DATABASE_URL).
  // Deliberately NO silent fs fallback: if the DB is unreachable we surface the
  // error — silently writing to the filesystem instead would split the data.
  if (process.env.EDGEPRESS_STORAGE === "postgres") {
    const { postgresKV } = await import("./postgres-kv");
    return await postgresKV();
  }
  try {
    // Host bindings come from the injected platform source (see platform.ts)
    // so core stays deployment-agnostic — no host SDK import here.
    const env = await getPlatformEnv();
    // Honor a custom binding name (EDGEPRESS_KV_BINDING) or any *_KV binding.
    const bindingName = process.env.EDGEPRESS_KV_BINDING;
    if (env) {
      if (bindingName && env[bindingName]) return env[bindingName] as KVNamespace;
      if (env.APP_KV) return env.APP_KV as KVNamespace;
      const kvKey = Object.keys(env).find((k) => k.endsWith("_KV"));
      if (kvKey) return env[kvKey] as KVNamespace;
    }
    if (process.env.EDGEPRESS_STORAGE === "kv") throw new Error("KV storage requires a configured binding");
    return null;
  } catch (err) {
    if (process.env.EDGEPRESS_STORAGE === "kv") throw err;
    return null;
  }
}

export async function readJsonDoc<T>(key: string, fallback: T): Promise<T> {
  const store = await kv();
  if (store) {
    const value = await store.get(key);
    return value ? (decodeDocument(key, JSON.parse(value)) as T) : fallback;
  }
  // Local filesystem fallback.
  try {
    const path = (await import("node:path")).default;
    const { readFile } = await import("node:fs/promises");
    const dir = process.env.DATA_DIR || path.join(process.cwd(), "data");
    return decodeDocument(key,JSON.parse(await readFile(path.join(dir, key), "utf8"))) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw err;
  }
}

export async function writeJsonDoc(key: string, data: unknown): Promise<void> {
  const store = await kv();
  if (store) {
    await store.put(key, JSON.stringify(encodeDocument(key,data)));
    await indexWrite(store, key, data);
    return;
  }
  const path = (await import("node:path")).default;
  const { mkdir, writeFile, rename, unlink } = await import("node:fs/promises");
  const { randomUUID } = await import("node:crypto");
  const dir = process.env.DATA_DIR || path.join(process.cwd(), "data");
  await mkdir(dir, { recursive: true });
  const target = path.join(dir, key);
  const temp = `${target}.${randomUUID()}.tmp`;
  try { await writeFile(temp, JSON.stringify(encodeDocument(key,data), null, 2), { encoding: "utf8", mode: 0o600 }); await rename(temp, target); } finally { await unlink(temp).catch(() => {}); }
}

/** Keys of stored documents starting with `prefix` — works on every adapter
 *  (KV/sqlite/postgres list; filesystem readdir). Used by append-log stores. */
export async function listJsonDocs(prefix: string): Promise<string[]> {
  const store = await kv();
  if (store) {
    const out: string[] = [];
    let cursor: string | undefined;
    do {
      const res = await store.list({ prefix, cursor });
      out.push(...res.keys.map((k) => k.name));
      cursor = res.list_complete ? undefined : res.cursor;
    } while (cursor);
    return out;
  }
  try {
    const path = (await import("node:path")).default;
    const { readdir } = await import("node:fs/promises");
    const dir = process.env.DATA_DIR || path.join(process.cwd(), "data");
    return (await readdir(dir)).filter((f) => f.startsWith(prefix));
  } catch {
    return [];
  }
}

// Page D1 scans to avoid one subrequest per document.
export async function readJsonDocsByPrefix<T>(prefix: string): Promise<{ key: string; value: T }[]> {
  const store = await kv();
  if (store?.scan) {
    const out: { key: string; value: T }[] = [];
    let cursor = "";
    const pageSize = 100;
    for (;;) {
      const rows = await store.scan(prefix, cursor, pageSize);
      for (const { key, value } of rows) out.push({ key, value: decodeDocument(key, JSON.parse(value)) as T });
      if (rows.length < pageSize) return out;
      cursor = rows[rows.length - 1].key;
    }
  }
  const keys = (await listJsonDocs(prefix)).filter(key => key.endsWith(".json"));
  const out: { key: string; value: T }[] = [];
  if (store && "getWithMetadata" in store) {
    // Native Workers KV supports bulk reads as one subrequest per 100 keys.
    const bulkGet = store.get as unknown as (keys: string[]) => Promise<Map<string, string | null>>;
    for (let i = 0; i < keys.length; i += 100) {
      const batch = await bulkGet.call(store, keys.slice(i, i + 100));
      for (const [key, value] of batch) {
        if (value !== null) out.push({ key, value: decodeDocument(key, JSON.parse(value)) as T });
      }
    }
    return out;
  }
  for (let i = 0; i < keys.length; i += 20) {
    const batch = await Promise.all(keys.slice(i, i + 20).map(async key => ({
      key,
      value: await readJsonDoc<T | undefined>(key, undefined),
    })));
    for (const item of batch) if (item.value !== undefined) out.push({ key: item.key, value: item.value });
  }
  return out;
}

/** Apply a validated restore as one transaction on database adapters. */
export async function restoreJsonDocs(entries: ReadonlyArray<readonly [string, unknown]>): Promise<void> {
  if (entries.length === 0) return;
  const store = await kv();
  if (store) {
    if (!store.putAll) throw new Error("Restore requires transactional storage. Restore the backup into D1, SQLite or PostgreSQL.");
    const encoded = entries.map(([key, value]) => [key, JSON.stringify(encodeDocument(key, value))] as const);
    await store.putAll(encoded);
    for (const [key, value] of entries) await indexWrite(store, key, value);
    return;
  }

  // Filesystem installations have no database transaction. Validate and
  // encode every record before writing, then restore previous values if a
  // write fails. Use an isolated data directory for a production restore.
  for (const [key, value] of entries) JSON.stringify(encodeDocument(key, value));
  const previous = await Promise.all(entries.map(async ([key]) => ({
    key,
    value: await readJsonDoc<unknown>(key, undefined),
  })));
  const written: string[] = [];
  try {
    for (const [key, value] of entries) {
      await writeJsonDoc(key, value);
      written.push(key);
    }
  } catch (error) {
    for (const key of written.reverse()) {
      const value = previous.find((entry) => entry.key === key)?.value;
      if (value === undefined) await deleteJsonDoc(key);
      else await writeJsonDoc(key, value);
    }
    throw error;
  }
}

export async function deleteJsonDoc(key: string): Promise<void> {
  const store = await kv();
  if (store) {
    await store.delete(key);
    await indexDelete(store, key);
    return;
  }
  try {
    const path = (await import("node:path")).default;
    const { unlink } = await import("node:fs/promises");
    const dir = process.env.DATA_DIR || path.join(process.cwd(), "data");
    await unlink(path.join(dir, key));
  } catch {
    /* already gone */
  }
}

/** Atomic single-document mutation. Rejects eventually consistent KV rather than
 * pretending a read/put sequence is transactional. Callbacks must be pure.
 * Omit `next` to return the result without rewriting the document. */
export async function atomicUpdate<T, R>(key: string, fallback: T, change: (current: T) => { next: T; result: R } | { result: R }): Promise<R> {
  if (!/^[a-zA-Z0-9_.-]+$/.test(key) || key === "." || key === "..") throw new Error("Invalid document key");
  const store = await kv();
  if (store) {
    if (!store.compareAndSwap) throw new Error("Atomic updates require D1, SQLite, PostgreSQL or filesystem storage");
    for (let i = 0; i < 20; i++) {
      const raw = await store.get(key);
      const mutation = change(raw === null ? fallback : decodeDocument(key,JSON.parse(raw)) as T);
      if (!("next" in mutation)) return mutation.result;
      const { next, result } = mutation;
      if (await store.compareAndSwap(key, raw, JSON.stringify(encodeDocument(key,next)))) {
        await indexWrite(store, key, next);
        return result;
      }
      await new Promise(resolve => setTimeout(resolve, 5 + i * 5));
    }
    throw new Error("Concurrent update; retry");
  }
  const path = (await import("node:path")).default;
  const { mkdir, rmdir, readFile } = await import("node:fs/promises");
  const dir = process.env.DATA_DIR || path.join(process.cwd(), "data");
  await mkdir(dir, { recursive: true });
  const lock = path.join(dir, `.${key}.lock`);
  for (let i = 0; ; i++) {
    try { await mkdir(lock); break; } catch (e) {
      // Windows file systems are slower to release a directory lock; wait up to ~10 s with jitter so many
      // concurrent writers queue up instead of failing.
      if ((e as NodeJS.ErrnoException).code !== "EEXIST" || i >= 500) throw new Error("Document is busy; retry or inspect stale lock");
      await new Promise(resolve => setTimeout(resolve, 10 + Math.floor(Math.random() * 20)));
    }
  }
  try {
    let current = fallback;
    try { current = decodeDocument(key,JSON.parse(await readFile(path.join(dir, key), "utf8"))) as T; }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
    const mutation = change(current);
    if ("next" in mutation) await writeJsonDoc(key, mutation.next);
    return mutation.result;
  } finally { await rmdir(lock); }
}
