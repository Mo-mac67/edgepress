/**
 * A D1 stand-in on node:sqlite that counts queries the way Cloudflare does: every statement run on its own is
 * one query, and a whole `batch()` is one query (run as one transaction). Used to keep request paths inside
 * D1's limit of 50 queries per request on the Workers Free plan.
 */
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { join } from "node:path";

type Arg = string | number | null;

export class FakeD1 {
  readonly db = new DatabaseSync(":memory:");
  queries = 0;
  constructor(migrationsDir: string) {
    for (const f of ["0001_docs.sql", "0002_records.sql"]) this.db.exec(readFileSync(join(migrationsDir, f), "utf8"));
  }
  private exec(sql: string, args: Arg[]) {
    const st = this.db.prepare(sql);
    if (/^\s*(SELECT|WITH)/i.test(sql)) return { results: st.all(...args) as Record<string, unknown>[], meta: { changes: 0 } };
    const r = st.run(...args);
    return { results: [] as Record<string, unknown>[], meta: { changes: Number(r.changes) } };
  }
  prepare(sql: string) {
    const make = (args: Arg[]) => ({
      sql, args,
      bind: (...a: unknown[]) => make(a as Arg[]),
      first: async <T>() => { this.queries++; return (this.exec(sql, args).results[0] as T) ?? null; },
      all: async <T>() => { this.queries++; return { results: this.exec(sql, args).results as T[] }; },
      run: async () => { this.queries++; return { meta: this.exec(sql, args).meta }; },
    });
    return make([]);
  }
  async batch(statements: { sql: string; args: Arg[] }[]) {
    this.queries++;
    this.db.exec("BEGIN");
    try {
      const out = statements.map((s) => this.exec(s.sql, s.args));
      this.db.exec("COMMIT");
      return out;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
}
