import type { KVNamespace } from "./storage";
import { RECORDS_SCHEMA, buildRecordQuery, pageFromRows } from "./records";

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
  const listStmt = db.prepare("SELECT key FROM docs ORDER BY key");

  const q = (i: number) => `?${i}`;
  cache = {
    records: {
      async upsert(m) {
        db.prepare("INSERT INTO edgepress_records(key,collection,id,ref,status,at) VALUES(?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET collection=excluded.collection,id=excluded.id,ref=excluded.ref,status=excluded.status,at=excluded.at")
          .run(m.key, m.collection, m.id, m.ref ?? null, m.status ?? null, m.at);
      },
      async remove(key) { db.prepare("DELETE FROM edgepress_records WHERE key=?").run(key); },
      async query(rq) {
        const { sql, args, limit } = buildRecordQuery(rq, q);
        return pageFromRows(db.prepare(sql).all(...(args as (string | number | null)[])) as { key: string; at: string }[], limit);
      },
      async count(collection) { return Number((db.prepare("SELECT COUNT(*) AS n FROM edgepress_records WHERE collection=?").get(collection) as { n: number }).n); },
      async clear(collection) { db.prepare("DELETE FROM edgepress_records WHERE collection=?").run(collection); },
      async claim(scope, key, owner) {
        db.prepare("INSERT OR IGNORE INTO edgepress_claims(scope,key,owner,at) VALUES(?,?,?,?)").run(scope, key, owner, new Date().toISOString());
        return (db.prepare("SELECT owner FROM edgepress_claims WHERE scope=? AND key=?").get(scope, key) as { owner?: string } | undefined)?.owner === owner;
      },
      async release(scope, key, owner) { db.prepare("DELETE FROM edgepress_claims WHERE scope=? AND key=? AND owner=?").run(scope, key, owner); },
      async claimMany(scope, keys, owner) {
        const at = new Date().toISOString();
        db.exec("BEGIN IMMEDIATE");
        try {
          const ins = db.prepare("INSERT OR IGNORE INTO edgepress_claims(scope,key,owner,at) VALUES(?,?,?,?)");
          let n = 0;
          for (const k of new Set(keys)) n += Number(ins.run(scope, k, owner, at).changes);
          if (n !== new Set(keys).size) { db.exec("ROLLBACK"); return false; }
          db.exec("COMMIT");
          return true;
        } catch (e) { db.exec("ROLLBACK"); throw e; }
      },
      async releaseOwner(scope, owner) { db.prepare("DELETE FROM edgepress_claims WHERE scope=? AND owner=?").run(scope, owner); },
      async claimOwner(scope, key) { return (db.prepare("SELECT owner FROM edgepress_claims WHERE scope=? AND key=?").get(scope, key) as { owner?: string } | undefined)?.owner ?? null; },
    },
    async get(key: string) {
      const row = getStmt.get(key) as { value?: string } | undefined;
      return row?.value ?? null;
    },
    async put(key: string, value: string) {
      putStmt.run(key, value);
    },
    async putAll(entries) {
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const [key, value] of entries) putStmt.run(key, value);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    async compareAndSwap(key: string, expected: string | null, value: string) {
      const result = expected === null ? db.prepare("INSERT OR IGNORE INTO docs (key,value) VALUES (?,?)").run(key,value) : db.prepare("UPDATE docs SET value=? WHERE key=? AND value=?").run(value,key,expected);
      return Number(result.changes) === 1;
    },
    async delete(key: string) {
      delStmt.run(key);
    },
    async list(options?: { prefix?: string; cursor?: string }) {
      const prefix = options?.prefix ?? "";
      const rows = listStmt.all() as { key: string }[];
      const keys = rows.filter((r) => r.key.startsWith(prefix)).map((r) => ({ name: r.key }));
      return { keys, list_complete: true as const };
    },
  };
  return cache;
}
