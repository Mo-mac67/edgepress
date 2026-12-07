import type { KVNamespace } from "./storage";
import { RECORDS_SCHEMA, buildRecordQuery, globToLike, pageFromRows, postgresStatement, type WriteOp } from "./records";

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

interface PgClient {
  query(text: string, params?: unknown[]): Promise<{ rows: Array<Record<string, string>> }>;
}
interface PgPool extends PgClient {
  connect(): Promise<PgClient & { release(): void }>;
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
  /** Runs `fn` on one connection inside a transaction. */
  async function tx<T>(fn: (c: PgClient) => Promise<T>): Promise<T> {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      const r = await fn(c);
      await c.query("COMMIT");
      return r;
    } catch (e) {
      await c.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  }
  const run = (c: PgClient, o: WriteOp) => { const st = postgresStatement(o); return c.query(st.sql, st.args); };
  cache = {
    records: {
      async upsert(m) { await run(pool, { op: "index", meta: m }); },
      async upsertMany(metas) { if (metas.length) await tx(async (c) => { for (const meta of metas) await run(c, { op: "index", meta }); }); },
      async remove(key) { await run(pool, { op: "unindex", key }); },
      async query(rq) {
        const { sql, args, limit } = buildRecordQuery(rq, q);
        return pageFromRows((await pool.query(sql, args)).rows as { key: string; at: string }[], limit);
      },
      async count(collection) { return Number((await pool.query("SELECT COUNT(*) AS n FROM edgepress_records WHERE collection=$1", [collection])).rows[0]?.n ?? 0); },
      async countDocs(globs) {
        const where = globs.map((_, i) => `key LIKE $${i + 1}`).join(" OR ");
        return Number((await pool.query(`SELECT COUNT(*) AS n FROM edgepress_docs WHERE ${where}`, globs.map(globToLike))).rows[0]?.n ?? 0);
      },
      async clear(collection) { await pool.query("DELETE FROM edgepress_records WHERE collection=$1", [collection]); },
      async claim(scope, key, owner) { return this.claimMany(scope, [key], owner); },
      async release(scope, key, owner) { await pool.query("DELETE FROM edgepress_claims WHERE scope=$1 AND key=$2 AND owner=$3", [scope, key, owner]); },
      async claimMany(scope, keys, owner) {
        const unique = [...new Set(keys)];
        const r = await pool.query("INSERT INTO edgepress_claims(scope,key,owner,at) SELECT $1, k, $2, $3 FROM unnest($4::text[]) AS k ON CONFLICT DO NOTHING RETURNING key", [scope, owner, new Date().toISOString(), unique]);
        if (r.rows.length === unique.length) return true;
        await pool.query("DELETE FROM edgepress_claims WHERE scope=$1 AND owner=$2", [scope, owner]);
        return false;
      },
      async claimAll(scope, rows) {
        if (!rows.length) return;
        await pool.query("INSERT INTO edgepress_claims(scope,key,owner,at) SELECT $1, k, o, $2 FROM unnest($3::text[], $4::text[]) AS t(k, o) ON CONFLICT DO NOTHING",
          [scope, new Date().toISOString(), rows.map((r) => r.key), rows.map((r) => r.owner)]);
      },
      async releaseOwner(scope, owner) { await pool.query("DELETE FROM edgepress_claims WHERE scope=$1 AND owner=$2", [scope, owner]); },
      async claimOwner(scope, key) { return (await pool.query("SELECT owner FROM edgepress_claims WHERE scope=$1 AND key=$2", [scope, key])).rows[0]?.owner ?? null; },
    },
    async get(key: string) {
      const r = await pool.query("SELECT value FROM edgepress_docs WHERE key = $1", [key]);
      return r.rows[0]?.value ?? null;
    },
    async getMany(keys) {
      if (!keys.length) return [];
      const r = await pool.query("SELECT key, value FROM edgepress_docs WHERE key = ANY($1::text[])", [keys]);
      const byKey = new Map(r.rows.map((row) => [row.key, row.value]));
      return keys.map((k) => byKey.get(k) ?? null);
    },
    async put(key: string, value: string) {
      await run(pool, { op: "put", key, value });
    },
    async putAll(entries) {
      await pool.query(
        "INSERT INTO edgepress_docs (key,value) SELECT * FROM unnest($1::text[], $2::text[]) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value",
        [entries.map(([key]) => key), entries.map(([, value]) => value)],
      );
    },
    async writeBatch(ops) {
      await tx(async (c) => { for (const o of ops) await run(c, o); });
    },
    async compareAndSwap(key: string, expected: string | null, value: string, extra: WriteOp[] = []) {
      return tx(async (c) => {
        const result = expected === null ? await c.query("INSERT INTO edgepress_docs (key,value) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING key", [key, value]) : await c.query("UPDATE edgepress_docs SET value=$2 WHERE key=$1 AND value=$3 RETURNING key", [key, value, expected]);
        const ok = result.rows.length === 1;
        if (ok) for (const o of extra) await run(c, o);
        return ok;
      });
    },
    async delete(key: string) {
      await run(pool, { op: "delete", key });
    },
    async scan(prefix: string, cursor: string, limit: number) {
      const r = await pool.query("SELECT key, value FROM edgepress_docs WHERE left(key, length($1)) = $1 AND key > $2 ORDER BY key LIMIT $3", [prefix, cursor, limit]);
      return r.rows as { key: string; value: string }[];
    },
    async list(options?: { prefix?: string; cursor?: string }) {
      const prefix = options?.prefix ?? "";
      const r = await pool.query("SELECT key FROM edgepress_docs WHERE left(key, length($1)) = $1 AND key > $2 ORDER BY key LIMIT 1001", [prefix, options?.cursor ?? ""]);
      const keys = r.rows.slice(0, 1000).map((row) => ({ name: row.key }));
      return { keys, list_complete: r.rows.length <= 1000, cursor: keys.at(-1)?.name };
    },
  };
  return cache;
}
