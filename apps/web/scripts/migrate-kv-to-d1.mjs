#!/usr/bin/env node
// Copy every EdgePress document from a Workers KV namespace into the D1 database (table edgepress_docs).
// Values are copied byte-for-byte, so encrypted documents stay encrypted and keep working with the same secrets.
//
//   node scripts/migrate-kv-to-d1.mjs --namespace-id <KV_ID> [--dry-run]
//
// Run from apps/web with wrangler logged in and wrangler.jsonc pointing at the target D1 (binding APP_DB).
// Safe to re-run: rows are upserted. Afterwards deploy with EDGEPRESS_STORAGE=d1 and keep the KV namespace
// until you have checked the site (it is never modified).
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const ns = args[args.indexOf("--namespace-id") + 1];
const dryRun = args.includes("--dry-run");
if (!ns || ns.startsWith("--")) { console.error("Usage: node scripts/migrate-kv-to-d1.mjs --namespace-id <KV_NAMESPACE_ID> [--dry-run]"); process.exit(2); }

const wrangler = (...a) => {
  const r = spawnSync("npx", ["--yes", "wrangler", ...a], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, shell: process.platform === "win32" });
  if (r.status !== 0) throw new Error(`wrangler ${a.slice(0, 3).join(" ")} failed:\n${(r.stderr || r.stdout).slice(-800)}`);
  return r.stdout;
};

const keys = JSON.parse(wrangler("kv", "key", "list", "--namespace-id", ns, "--remote")).map((k) => k.name).filter((k) => k.endsWith(".json"));
console.log(`${keys.length} documents found in KV namespace ${ns}`);
if (dryRun) { for (const k of keys) console.log("  " + k); console.log("Dry run: nothing written."); process.exit(0); }

const dir = mkdtempSync(join(tmpdir(), "edgepress-migrate-"));
const quote = (v) => "'" + v.replaceAll("'", "''") + "'";
try {
  let batch = [], copied = 0, part = 0;
  const flush = () => {
    if (!batch.length) return;
    const file = join(dir, `part-${part++}.sql`);
    writeFileSync(file, batch.join("\n"), { mode: 0o600 });
    wrangler("d1", "execute", "APP_DB", "--remote", "--file", file);
    copied += batch.length; batch = [];
    console.log(`  copied ${copied}/${keys.length}`);
  };
  for (const key of keys) {
    const value = wrangler("kv", "key", "get", key, "--namespace-id", ns, "--remote", "--text");
    JSON.parse(value); // refuse to copy anything that is not valid JSON
    batch.push(`INSERT INTO edgepress_docs(key, value) VALUES (${quote(key)}, ${quote(value)}) ON CONFLICT(key) DO UPDATE SET value = excluded.value;`);
    if (batch.length >= 50) flush();
  }
  flush();
  const count = JSON.parse(wrangler("d1", "execute", "APP_DB", "--remote", "--json", "--command", "SELECT COUNT(*) AS n FROM edgepress_docs"))[0]?.results?.[0]?.n;
  console.log(`Done: ${copied} documents copied; D1 now holds ${count} documents.`);
  if (typeof count === "number" && count < copied) { console.error("D1 holds fewer rows than were copied: do not switch storage yet."); process.exitCode = 1; }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
