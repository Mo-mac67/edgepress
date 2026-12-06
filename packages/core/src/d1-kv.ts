import type { KVNamespace } from "./storage";
import { COUNT_GLOB_SQL, buildRecordQuery, pageFromRows, prefixRange, sqliteStatement, type WriteOp } from "./records";

type Statement = { bind(...values: unknown[]): Statement; first<T>(): Promise<T | null>; all<T>(): Promise<{ results: T[] }>; run(): Promise<{ meta: { changes: number } }> };
type D1 = { prepare(sql: string): Statement; batch<T = unknown>(statements: Statement[]): Promise<{ results?: T[]; meta?: { changes?: number } }[]> };

/**
 * D1 adapter. D1 allows 50 queries per request on the Workers Free plan (1,000 on Paid), and a `batch()` counts
 * as ONE query (it also runs as one transaction). So anything that touches several rows is sent as a batch:
 * reading many documents, writing a document with its index row, claiming booking times.
 * Apply migrations/0001_docs.sql and 0002_records.sql before selecting EDGEPRESS_STORAGE=d1.
 */
const BATCH = 500; // statements per batch: well inside D1's request size, and still one query each

export function d1KV(binding: unknown): KVNamespace {
  const db = binding as D1;
  const q = (i: number) => `?${i}`;
  const stmt = (o: WriteOp) => { const s = sqliteStatement(o); return db.prepare(s.sql).bind(...s.args); };
  async function inBatches(statements: Statement[]): Promise<void> {
    for (let i = 0; i < statements.length; i += BATCH) await db.batch(statements.slice(i, i + BATCH));
  }
  return {
    records: {
      async upsert(m) { await stmt({ op: "index", meta: m }).run(); },
      async upsertMany(metas) { if (metas.length) await inBatches(metas.map((meta) => stmt({ op: "index", meta }))); },
      async remove(key) { await stmt({ op: "unindex", key }).run(); },
      async query(rq) {
        const { sql, args, limit } = buildRecordQuery(rq, q);
        const { results } = await db.prepare(sql).bind(...args).all<{ key: string; at: string }>();
        return pageFromRows(results, limit);
      },
      async count(collection) { return (await db.prepare("SELECT COUNT(*) AS n FROM edgepress_records WHERE collection=?").bind(collection).first<{ n: number }>())?.n ?? 0; },
      async countDocs(globs) { return (await db.prepare(COUNT_GLOB_SQL(globs.length)).bind(...globs).first<{ n: number }>())?.n ?? 0; },
      async clear(collection) { await db.prepare("DELETE FROM edgepress_records WHERE collection=?").bind(collection).run(); },
      async claim(scope, key, owner) { return this.claimMany(scope, [key], owner); },
      async release(scope, key, owner) { await db.prepare("DELETE FROM edgepress_claims WHERE scope=? AND key=? AND owner=?").bind(scope, key, owner).run(); },
      async claimMany(scope, keys, owner) {
        const at = new Date().toISOString();
        const unique = [...new Set(keys)];
        const ins = "INSERT OR IGNORE INTO edgepress_claims(scope,key,owner,at) VALUES(?,?,?,?)";
        // One batch: insert every key, then count what this owner now holds. Same transaction, one query.
        const res = await db.batch<{ n: number }>([
          ...unique.map((k) => db.prepare(ins).bind(scope, k, owner, at)),
          db.prepare("SELECT COUNT(*) AS n FROM edgepress_claims WHERE scope=? AND owner=?").bind(scope, owner),
        ]);
        const n = res.at(-1)?.results?.[0]?.n ?? 0;
        if (n === unique.length) return true;
        await db.prepare("DELETE FROM edgepress_claims WHERE scope=? AND owner=?").bind(scope, owner).run();
        return false;
      },
      async claimAll(scope, rows) {
        const at = new Date().toISOString();
        const ins = "INSERT OR IGNORE INTO edgepress_claims(scope,key,owner,at) VALUES(?,?,?,?)";
        if (rows.length) await inBatches(rows.map((r) => db.prepare(ins).bind(scope, r.key, r.owner, at)));
      },
      async releaseOwner(scope, owner) { await db.prepare("DELETE FROM edgepress_claims WHERE scope=? AND owner=?").bind(scope, owner).run(); },
      async claimOwner(scope, key) { return (await db.prepare("SELECT owner FROM edgepress_claims WHERE scope=? AND key=?").bind(scope, key).first<{ owner: string }>())?.owner ?? null; },
    },
    async get(key) { return (await db.prepare("SELECT value FROM edgepress_docs WHERE key=?").bind(key).first<{ value: string }>())?.value ?? null; },
    async getMany(keys) {
      const out: (string | null)[] = [];
      for (let i = 0; i < keys.length; i += BATCH) {
        const part = keys.slice(i, i + BATCH);
        const res = await db.batch<{ value: string }>(part.map((k) => db.prepare("SELECT value FROM edgepress_docs WHERE key=?").bind(k)));
        for (const r of res) out.push(r.results?.[0]?.value ?? null);
      }
      return out;
    },
    async put(key, value) { await stmt({ op: "put", key, value }).run(); },
    // One batch = one transaction: a restore or a batch import lands completely or not at all.
    async putAll(entries) { await db.batch(entries.map(([key, value]) => stmt({ op: "put", key, value }))); },
    async writeBatch(ops) { await db.batch(ops.map(stmt)); },
    async compareAndSwap(key, expected, value, extra = []) {
      const swap = expected === null
        ? db.prepare("INSERT OR IGNORE INTO edgepress_docs(key,value) VALUES(?,?)").bind(key, value)
        : db.prepare("UPDATE edgepress_docs SET value=? WHERE key=? AND value=?").bind(value, key, expected);
      if (!extra.length) return (await swap.run()).meta.changes === 1;
      // Index rows ride in the same transaction, guarded so they apply only if the swap did.
      const guarded = extra.map((o) => {
        if (o.op !== "index") throw new Error("compareAndSwap only carries index rows");
        const s = sqliteStatement(o);
        return db.prepare(s.sql.replace("VALUES(?,?,?,?,?,?)", "SELECT ?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM edgepress_docs WHERE key=? AND value=?)")).bind(...s.args, key, value);
      });
      const res = await db.batch([swap, ...guarded]);
      return (res[0]?.meta?.changes ?? 0) === 1;
    },
    async delete(key) { await stmt({ op: "delete", key }).run(); },
    // Prefix lookups are key ranges, so D1 walks the primary-key index (rows read = rows returned).
    async scan(prefix, cursor, limit) {
      const [lo, hi] = prefixRange(prefix);
      const { results } = await db.prepare("SELECT key, value FROM edgepress_docs WHERE key >= ? AND key < ? AND key > ? ORDER BY key LIMIT ?").bind(lo, hi, cursor, limit).all<{ key: string; value: string }>();
      return results;
    },
    async list(options) {
      const [lo, hi] = prefixRange(options?.prefix ?? "");
      const { results } = await db.prepare("SELECT key AS name FROM edgepress_docs WHERE key >= ? AND key < ? AND key > ? ORDER BY key LIMIT 1001").bind(lo, hi, options?.cursor ?? "").all<{ name: string }>();
      const keys = results.slice(0, 1000);
      return { keys, list_complete: results.length <= 1000, cursor: keys.at(-1)?.name };
    },
  };
}
