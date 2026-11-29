import type { KVNamespace } from "./storage";
type Statement = { bind(...values: unknown[]): Statement; first<T>(): Promise<T | null>; all<T>(): Promise<{ results: T[] }>; run(): Promise<{ meta: { changes: number } }> };
type D1 = { prepare(sql: string): Statement; batch(statements: Statement[]): Promise<unknown> };
/** Apply migrations/0001_docs.sql before selecting EDGEPRESS_STORAGE=d1. */
export function d1KV(binding: unknown): KVNamespace {
  const db = binding as D1;
  return {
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
