import type { KVNamespace } from "./storage";
import { RECORDS_SCHEMA, buildRecordQuery, pageFromRows } from "./records";

/**
 * PostgreSQL storage adapter (self-host option). Exposes a KVNamespace-style
 * interface over a single `edgepress_docs(key, value)` table, so everything —
 * including backup/restore — works unchanged.
 *
 * Enabled with EDGEPRESS_STORAGE=postgres + DATABASE_URL. The `pg` driver is an
 * OPTIONAL peer dependency (`npm install pg`) loaded via a webpackIgnore'd
 * dynamic import, so it's never bundled into the Cloudflare/Workers build and
 * isn't required unless you actually use Postgres. Falls back to fs if missing.
 */

interface PgPool {
  query(text: string, params?: unknown[]): Promise<{ rows: Array<Record<string, string>> }>;
}
type PoolConfig = { connectionString?: string; max?: number; idleTimeoutMillis?: number };

let cache: KVNamespace | null = null;

export async function postgresKV(): Promise<KVNamespace> {
  if (cache) return cache;

  // Import `pg` in a way NO bundler can statically analyze (webpack dev, webpack
  // prod, and OpenNext's esbuild pass all leave it alone) — it stays a pure
  // runtime import, needed only when Postgres mode is actually used. `pg` is an
  // optional peer dependency; this whole module only loads in postgres mode.
  const importDynamic = new Function("m", "return import(m)") as (m: string) => Promise<{ Pool?: new (c: PoolConfig) => PgPool; default?: { Pool: new (c: PoolConfig) => PgPool } }>;
  const pg = await importDynamic("pg");
  const Pool = pg.Pool ?? pg.default?.Pool;
  if (!Pool) throw new Error("pg driver not available");
  // Small pool + quick idle release: a CMS does short KV-style queries, and in
  // dev each route bundle gets its own module instance (= its own pool), so
  // holding idle connections would starve small/single-connection servers.
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: Number(process.env.PG_POOL_MAX || 3),
    idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS || 1000),
  });
  await pool.query("CREATE TABLE IF NOT EXISTS edgepress_docs (key text PRIMARY KEY, value text NOT NULL)");
  for (const sql of RECORDS_SCHEMA) await pool.query(sql);

  const q = (i: number) => `$${i}`;
  cache = {
    records: {
      async upsert(m) {
        await pool.query("INSERT INTO edgepress_records(key,collection,id,ref,status,at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(key) DO UPDATE SET collection=EXCLUDED.collection,id=EXCLUDED.id,ref=EXCLUDED.ref,status=EXCLUDED.status,at=EXCLUDED.at",
          [m.key, m.collection, m.id, m.ref ?? null, m.status ?? null, m.at]);
      },
      async remove(key) { await pool.query("DELETE FROM edgepress_records WHERE key=$1", [key]); },
      async query(rq) {
        const { sql, args, limit } = buildRecordQuery(rq, q);
        return pageFromRows((await pool.query(sql, args)).rows as { key: string; at: string }[], limit);
      },
      async count(collection) { return Number((await pool.query("SELECT COUNT(*) AS n FROM edgepress_records WHERE collection=$1", [collection])).rows[0]?.n ?? 0); },
      async clear(collection) { await pool.query("DELETE FROM edgepress_records WHERE collection=$1", [collection]); },
      async claim(scope, key, owner) {
        await pool.query("INSERT INTO edgepress_claims(scope,key,owner,at) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING", [scope, key, owner, new Date().toISOString()]);
        return (await pool.query("SELECT owner FROM edgepress_claims WHERE scope=$1 AND key=$2", [scope, key])).rows[0]?.owner === owner;
      },
      async release(scope, key, owner) { await pool.query("DELETE FROM edgepress_claims WHERE scope=$1 AND key=$2 AND owner=$3", [scope, key, owner]); },
      async claimMany(scope, keys, owner) {
        const unique = [...new Set(keys)];
        const r = await pool.query("INSERT INTO edgepress_claims(scope,key,owner,at) SELECT $1, k, $2, $3 FROM unnest($4::text[]) AS k ON CONFLICT DO NOTHING RETURNING key", [scope, owner, new Date().toISOString(), unique]);
        if (r.rows.length === unique.length) return true;
        await pool.query("DELETE FROM edgepress_claims WHERE scope=$1 AND owner=$2", [scope, owner]);
        return false;
      },
      async releaseOwner(scope, owner) { await pool.query("DELETE FROM edgepress_claims WHERE scope=$1 AND owner=$2", [scope, owner]); },
      async claimOwner(scope, key) { return (await pool.query("SELECT owner FROM edgepress_claims WHERE scope=$1 AND key=$2", [scope, key])).rows[0]?.owner ?? null; },
    },
    async get(key: string) {
      const r = await pool.query("SELECT value FROM edgepress_docs WHERE key = $1", [key]);
      return r.rows[0]?.value ?? null;
    },
    async put(key: string, value: string) {
      await pool.query("INSERT INTO edgepress_docs (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [key, value]);
    },
    async putAll(entries) {
      await pool.query(
        "INSERT INTO edgepress_docs (key,value) SELECT * FROM unnest($1::text[], $2::text[]) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value",
        [entries.map(([key]) => key), entries.map(([, value]) => value)],
      );
    },
    async compareAndSwap(key: string, expected: string | null, value: string) {
      const result = expected === null ? await pool.query("INSERT INTO edgepress_docs (key,value) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING key",[key,value]) : await pool.query("UPDATE edgepress_docs SET value=$2 WHERE key=$1 AND value=$3 RETURNING key",[key,value,expected]);
      return result.rows.length === 1;
    },
    async delete(key: string) {
      await pool.query("DELETE FROM edgepress_docs WHERE key = $1", [key]);
    },
    async list(options?: { prefix?: string; cursor?: string }) {
      const r = await pool.query("SELECT key FROM edgepress_docs ORDER BY key");
      const prefix = options?.prefix ?? "";
      return { keys: r.rows.filter((row) => row.key.startsWith(prefix)).map((row) => ({ name: row.key })), list_complete: true as const };
    },
  };
  return cache;
}
