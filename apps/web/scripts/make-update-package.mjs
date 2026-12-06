// 4.0 one-click update: the package a site installs from its own admin (Updates › Update from here).
//   node scripts/make-update-package.mjs        (after make-release-bundle.mjs)
// Writes, next to package.json:
//   edgepress-update.zip   modules/<name> (the Worker, bundled exactly as `wrangler deploy` bundles it) and
//                          assets/<path> (the static files)
//   edgepress-update.json  what the admin checks and installs: version, the zip's sha256, each module and asset with
//                          its sha256 (and the asset hash Cloudflare's upload API uses), the compatibility settings
//                          and the database migrations (SQL inline, applied by the site itself).
// The release workflow attests both files; the site refuses a package without a GitHub attestation.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, relative, sep } from "node:path";
import { zipSync } from "fflate";
import { createBLAKE3 } from "hash-wasm";

const app = join(import.meta.dirname, "..");
const bundle = join(app, "release-bundle");
if (!existsSync(join(bundle, "edgepress-worker.mjs"))) { console.error("Build the release bundle first: node scripts/make-release-bundle.mjs"); process.exit(1); }
const version = readFileSync(join(bundle, "VERSION"), "utf8").trim();
const template = readFileSync(join(bundle, "wrangler.template.jsonc"), "utf8");
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

// 1. The Worker, bundled by wrangler itself (same output as a toolkit deploy). The names below are placeholders:
//    bindings are never taken from this package (the site keeps its own: see lib/one-click-update.ts).
const cfgPath = join(bundle, "wrangler.update-package.jsonc");
writeFileSync(cfgPath, template
  .replace(/__NAME__/g, "edgepress").replace("__DB_NAME__", "edgepress").replace("__DB_ID__", "00000000-0000-4000-8000-000000000000")
  .replace("__BUCKET__", "edgepress-media").replace("__WORKERS_DEV__", "true").replace("__ROUTES__", "").replace("__EXTRA_VARS__", "")
  .replace("__CRONS__", "[]").replace("__RL1__", "1001").replace("__RL2__", "1002"));
const outdir = mkdtempSync(join(tmpdir(), "ep-update-modules-"));
try {
  const r = spawnSync(process.execPath, [join(app, "node_modules", "wrangler", "bin", "wrangler.js"), "deploy", "--dry-run", "--outdir", outdir, "-c", cfgPath], { cwd: bundle, stdio: "inherit", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
  if (r.status !== 0) process.exit(r.status ?? 1);
} finally {
  rmSync(cfgPath, { force: true });
}
const config = {
  compatibility_date: /"compatibility_date":\s*"([\d-]+)"/.exec(template)?.[1],
  compatibility_flags: JSON.parse(/"compatibility_flags":\s*(\[[^\]]*\])/.exec(template)?.[1] ?? "[]"),
};
if (!config.compatibility_date) { console.error("No compatibility_date in wrangler.template.jsonc"); process.exit(1); }
const MODULE_TYPES = { ".js": "esm", ".mjs": "esm", ".cjs": "commonjs", ".wasm": "wasm", ".txt": "text", ".html": "text", ".bin": "data" };
const files = {};
const modules = readdirSync(outdir).filter((f) => f !== "README.md" && !f.endsWith(".map")).map((name) => {
  const buf = readFileSync(join(outdir, name));
  files[`modules/${name}`] = new Uint8Array(buf);
  return { name, type: MODULE_TYPES[extname(name)] ?? "data", size: buf.length, sha256: sha256(buf) };
});
rmSync(outdir, { recursive: true, force: true });
const main = modules.find((m) => m.name === "edgepress-worker.js") ?? modules.find((m) => m.type === "esm");
if (!main) { console.error("wrangler produced no Worker module"); process.exit(1); }

// 2. Static assets, hashed the way Cloudflare's asset upload expects (as wrangler does: BLAKE3 of the base64 content
//    and the extension, first 32 hex characters), plus a sha256 the admin checks after download.
const blake3 = await createBLAKE3();
const assetsDir = join(bundle, ".open-next", "assets");
const walk = (dir) => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const TYPES = { html: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8", json: "application/json", txt: "text/plain; charset=utf-8", xml: "application/xml", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", ico: "image/x-icon", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf", map: "application/json", webmanifest: "application/manifest+json", pdf: "application/pdf", mp4: "video/mp4", webm: "video/webm" };
const assets = {};
for (const file of walk(assetsDir)) {
  const rel = relative(assetsDir, file).split(sep).join("/");
  if (rel === ".assetsignore") continue;
  const buf = readFileSync(file);
  if (buf.length > 25 * 1024 * 1024) { console.error(`Asset too large for Cloudflare: ${rel}`); process.exit(1); }
  const ext = extname(file).slice(1);
  const hash = blake3.init().update(buf.toString("base64")).update(ext).digest("hex").slice(0, 32);
  assets[`/${rel}`] = { hash, size: buf.length, sha256: sha256(buf), contentType: TYPES[ext.toLowerCase()] ?? "application/octet-stream" };
  files[`assets/${rel}`] = new Uint8Array(buf);
}

// 3. Database migrations (applied by the site through its own database binding, recorded like wrangler does).
const migrationsDir = join(bundle, "migrations");
const migrations = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort().map((name) => {
  const sql = readFileSync(join(migrationsDir, name), "utf8");
  return { name, sha256: sha256(sql), sql };
});

const zip = zipSync(files, { level: 6 });
writeFileSync(join(app, "edgepress-update.zip"), zip);
const manifest = {
  format: 1,
  version,
  createdAt: new Date().toISOString(),
  package: { name: "edgepress-update.zip", size: zip.length, sha256: sha256(zip) },
  main_module: main.name,
  modules,
  compatibility_date: config.compatibility_date,
  compatibility_flags: config.compatibility_flags ?? [],
  assets,
  migrations,
};
writeFileSync(join(app, "edgepress-update.json"), JSON.stringify(manifest));
console.log(`edgepress-update.zip: ${(zip.length / 1048576).toFixed(1)} MB, ${modules.length} module(s), ${Object.keys(assets).length} assets, ${migrations.length} migrations (v${version})`);
