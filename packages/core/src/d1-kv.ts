import type { KVNamespace } from "./storage";
import { buildRecordQuery, pageFromRows } from "./records";
type Statement = { bind(...values: unknown[]): Statement; first<T>(): Promise<T | null>; all<T>(): Promise<{ results: T[] }>; run(): Promise<{ meta: { changes: number } }> };
type D1 = { prepare(sql: string): Statement; batch(statements: Statement[]): Promise<unknown> };
/** Apply migrations/0001_docs.sql before selecting EDGEPRESS_STORAGE=d1. */
export function d1KV(binding: unknown): KVNamespace {
  const db = binding as D1;
  const q = (i: number) => `?${i}`;
  return {
    records: {
      async upsert(m) {
        await db.prepare("INSERT INTO edgepress_records(key,collection,id,ref,status,at) VALUES(?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET collection=excluded.collection,id=excluded.id,ref=excluded.ref,status=excluded.status,at=excluded.at")
          .bind(m.key, m.collection, m.id, m.ref ?? null, m.status ?? null, m.at).run();
      },
      async remove(key) { await db.prepare("DELETE FROM edgepress_records WHERE key=?").bind(key).run(); },
      async query(rq) {
        const { sql, args, limit } = buildRecordQuery(rq, q);
        const { results } = await db.prepare(sql).bind(...args).all<{ key: string; at: string }>();
        return pageFromRows(results, limit);
      },
      async count(collection) { return (await db.prepare("SELECT COUNT(*) AS n FROM edgepress_records WHERE collection=?").bind(collection).first<{ n: number }>())?.n ?? 0; },
      async clear(collection) { await db.prepare("DELETE FROM edgepress_records WHERE collection=?").bind(collection).run(); },
      async claim(scope, key, owner) {
        await db.prepare("INSERT OR IGNORE INTO edgepress_claims(scope,key,owner,at) VALUES(?,?,?,?)").bind(scope, key, owner, new Date().toISOString()).run();
        return (await db.prepare("SELECT owner FROM edgepress_claims WHERE scope=? AND key=?").bind(scope, key).first<{ owner: string }>())?.owner === owner;
      },
      async release(scope, key, owner) { await db.prepare("DELETE FROM edgepress_claims WHERE scope=? AND key=? AND owner=?").bind(scope, key, owner).run(); },
      async claimMany(scope, keys, owner) {
        const at = new Date().toISOString();
        const ins = db.prepare("INSERT OR IGNORE INTO edgepress_claims(scope,key,owner,at) VALUES(?,?,?,?)");
        await db.batch(keys.map(k => ins.bind(scope, k, owner, at)));
        const n = (await db.prepare("SELECT COUNT(*) AS n FROM edgepress_claims WHERE scope=? AND owner=?").bind(scope, owner).first<{ n: number }>())?.n ?? 0;
        if (n === new Set(keys).size) return true;
        await db.prepare("DELETE FROM edgepress_claims WHERE scope=? AND owner=?").bind(scope, owner).run();
        return false;
      },
      async releaseOwner(scope, owner) { await db.prepare("DELETE FROM edgepress_claims WHERE scope=? AND owner=?").bind(scope, owner).run(); },
      async claimOwner(scope, key) { return (await db.prepare("SELECT owner FROM edgepress_claims WHERE scope=? AND key=?").bind(scope, key).first<{ owner: string }>())?.owner ?? null; },
    },
    async get(key) { return (await db.prepare("SELECT value FROM edgepress_docs WHERE key=?").bind(key).first<{value:string}>())?.value ?? null; },
    async put(key,value) { await db.prepare("INSERT INTO edgepress_docs(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(key,value).run(); },
    async putAll(entries) {
      const sql = "INSERT INTO edgepress_docs(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value";
      await db.batch(entries.map(([key, value]) => db.prepare(sql).bind(key, value)));
    },
    async compareAndSwap(key,expected,value) {
      const stmt = expected === null ? db.prepare("INSERT OR IGNORE INTO edgepress_docs(key,value) VALUES(?,?)").bind(key,value) : db.prepare("UPDATE edgepress_docs SET value=? WHERE key=? AND value=?").bind(value,key,expected);
      return (await stmt.run()).meta.changes === 1;
    },
    async delete(key) { await db.prepare("DELETE FROM edgepress_docs WHERE key=?").bind(key).run(); },
    async scan(prefix, cursor, limit) {
      const { results } = await db.prepare("SELECT key, value FROM edgepress_docs WHERE substr(key,1,length(?))=? AND key>? ORDER BY key LIMIT ?").bind(prefix,prefix,cursor,limit).all<{key:string;value:string}>();
      return results;
    },
    async list(options) {
      const prefix = options?.prefix ?? "";
      const { results } = await db.prepare("SELECT key AS name FROM edgepress_docs WHERE substr(key,1,length(?))=? AND key>? ORDER BY key LIMIT 501").bind(prefix,prefix,options?.cursor ?? "").all<{name:string}>();
      const keys = results.slice(0,500);
      return { keys, list_complete: results.length <= 500, cursor: keys.at(-1)?.name };
    }
  };
}
