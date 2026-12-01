import type { KVNamespace } from "./storage";
import { COUNT_GLOB_SQL, RECORDS_SCHEMA, buildRecordQuery, pageFromRows, prefixRange, sqliteStatement, type WriteOp } from "./records";

/**
 * SQLite storage adapter (self-host option). Exposes a KVNamespace-compatible
 * interface backed by Node's built-in `node:sqlite`, so EVERYTHING that goes
 * through the storage layer — including backup/restore — works unchanged.
 *
 * Enabled with EDGEPRESS_STORAGE=sqlite. Loaded ONLY via dynamic import from
 * storage.ts, so the Cloudflare/Workers bundle never touches it. Requires Node
 * 22.5+ (node:sqlite is built in — no native dependency to compile). If it
 * isn't available, storage.ts falls back to the filesystem adapter.
 */

let cache: KVNamespace | null = null;
let closeDatabase: (() => void) | undefined;

export function closeSqliteKV(): void {
  closeDatabase?.();
  closeDatabase = undefined;
  cache = null;
}

export async function sqliteKV(): Promise<KVNamespace> {
  if (cache) return cache;

  // webpackIgnore: keep this a native runtime import so the Cloudflare/Workers
  // bundle never tries to resolve node:sqlite (it only runs in Node self-host).
  const { DatabaseSync } = await import(/* webpackIgnore: true */ "node:sqlite");
  const path = (await import("node:path")).default;
  const { mkdirSync } = await import("node:fs");

  const dir = process.env.DATA_DIR || path.join(process.cwd(), "data");
  mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, "edgepress.sqlite"));
  closeDatabase = () => db.close();
  db.exec("CREATE TABLE IF NOT EXISTS docs (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  for (const sql of RECORDS_SCHEMA) db.exec(sql);

  const getStmt = db.prepare("SELECT value FROM docs WHERE key = ?");
  const putStmt = db.prepare("INSERT INTO docs (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
  const delStmt = db.prepare("DELETE FROM docs WHERE key = ?");
  const listStmt = db.prepare("SELECT key FROM docs WHERE key >= ? AND key < ? AND key > ? ORDER BY key LIMIT 1001");
  const scanStmt = db.prepare("SELECT key, value FROM docs WHERE key >= ? AND key < ? AND key > ? ORDER BY key LIMIT ?");
  type Arg = string | number | null;
  const exec = (o: WriteOp) => { const st = sqliteStatement(o, "docs"); db.prepare(st.sql).run(...st.args); };
  /** Runs `fn` in one transaction (node:sqlite is synchronous, so nothing interleaves). */
  function tx<T>(fn: () => T): T {
    db.exec("BEGIN IMMEDIATE");
    try { const r = fn(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; }
  }

  const q = (i: number) => `?${i}`;
  cache = {
    records: {
      async upsert(m) { exec({ op: "index", meta: m }); },
      async upsertMany(metas) { tx(() => { for (const meta of metas) exec({ op: "index", meta }); }); },
      async remove(key) { exec({ op: "unindex", key }); },
      async query(rq) {
        const { sql, args, limit } = buildRecordQuery(rq, q);
        return pageFromRows(db.prepare(sql).all(...(args as Arg[])) as { key: string; at: string }[], limit);
      },
      async count(collection) { return Number((db.prepare("SELECT COUNT(*) AS n FROM edgepress_records WHERE collection=?").get(collection) as { n: number }).n); },
      async countDocs(globs) { return Number((db.prepare(COUNT_GLOB_SQL(globs.length, "docs")).get(...globs) as { n: number }).n); },
      async clear(collection) { db.prepare("DELETE FROM edgepress_records WHERE collection=?").run(collection); },
      async claim(scope, key, owner) { return this.claimMany(scope, [key], owner); },
      async release(scope, key, owner) { db.prepare("DELETE FROM edgepress_claims WHERE scope=? AND key=? AND owner=?").run(scope, key, owner); },
      async claimMany(scope, keys, owner) {
        const at = new Date().toISOString();
        const unique = [...new Set(keys)];
        db.exec("BEGIN IMMEDIATE");
        try {
          const ins = db.prepare("INSERT OR IGNORE INTO edgepress_claims(scope,key,owner,at) VALUES(?,?,?,?)");
          let n = 0;
          for (const k of unique) n += Number(ins.run(scope, k, owner, at).changes);
          if (n !== unique.length) { db.exec("ROLLBACK"); return false; }
          db.exec("COMMIT");
          return true;
        } catch (e) { db.exec("ROLLBACK"); throw e; }
      },
      async claimAll(scope, rows) {
        const at = new Date().toISOString();
        const ins = db.prepare("INSERT OR IGNORE INTO edgepress_claims(scope,key,owner,at) VALUES(?,?,?,?)");
        tx(() => { for (const r of rows) ins.run(scope, r.key, r.owner, at); });
      },
      async releaseOwner(scope, owner) { db.prepare("DELETE FROM edgepress_claims WHERE scope=? AND owner=?").run(scope, owner); },
      async claimOwner(scope, key) { return (db.prepare("SELECT owner FROM edgepress_claims WHERE scope=? AND key=?").get(scope, key) as { owner?: string } | undefined)?.owner ?? null; },
    },
    async get(key: string) {
      const row = getStmt.get(key) as { value?: string } | undefined;
      return row?.value ?? null;
    },
    async getMany(keys) {
      return keys.map((k) => (getStmt.get(k) as { value?: string } | undefined)?.value ?? null);
    },
    async put(key: string, value: string) {
      putStmt.run(key, value);
    },
    async putAll(entries) {
      tx(() => { for (const [key, value] of entries) putStmt.run(key, value); });
    },
    async writeBatch(ops) {
      tx(() => { for (const o of ops) exec(o); });
    },
    async compareAndSwap(key: string, expected: string | null, value: string, extra: WriteOp[] = []) {
      return tx(() => {
        const result = expected === null ? db.prepare("INSERT OR IGNORE INTO docs (key,value) VALUES (?,?)").run(key, value) : db.prepare("UPDATE docs SET value=? WHERE key=? AND value=?").run(value, key, expected);
        const ok = Number(result.changes) === 1;
        if (ok) for (const o of extra) exec(o);
        return ok;
      });
    },
    async delete(key: string) {
      delStmt.run(key);
    },
    async scan(prefix: string, cursor: string, limit: number) {
      const [lo, hi] = prefixRange(prefix);
      return scanStmt.all(lo, hi, cursor, limit) as { key: string; value: string }[];
    },
    async list(options?: { prefix?: string; cursor?: string }) {
      const prefix = options?.prefix ?? "";
      const [lo, hi] = prefixRange(prefix);
      const rows = listStmt.all(lo, hi, options?.cursor ?? "") as { key: string }[];
      const keys = rows.slice(0, 1000).map((r) => ({ name: r.key }));
      return { keys, list_complete: rows.length <= 1000, cursor: keys.at(-1)?.name };
    },
  };
  return cache;
}
