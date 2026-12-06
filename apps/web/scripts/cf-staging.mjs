// 4.0 real Cloudflare staging: deploys the release bundle to a Worker of its own, `edgepress-ci-staging`, with its
// own D1 database and R2 bucket, then tests it over the internet (D1, R2, outbound requests, pages, sign-in,
// the staging lock, the error log, synced sections). Run by CI after the local workerd smoke test.
//
//   node scripts/cf-staging.mjs                 with the CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID environment variables
//   node scripts/cf-staging.mjs --dry-run      only writes the config it would deploy
//
// Without the two secrets it does nothing and says so (exit 0). It only ever touches resources with the names
// below: no routes, no custom domains, no other Worker, database or bucket. The database is recreated on every run
// so each run starts from a fresh install; the bucket is kept.
//
// The token needs (Cloudflare → My Profile → API Tokens → Create Custom Token), for this account only:
//   Account › Workers Scripts › Edit, Account › D1 › Edit, Account › Workers R2 Storage › Edit,
//   Account › Account Settings › Read. Give it an end date (TTL).
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const NAME = "edgepress-ci-staging";
const DB = "edgepress-ci-staging";
const BUCKET = "edgepress-ci-staging-media";
const DRY = process.argv.includes("--dry-run");

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
const bundle = join(app, "release-bundle");
const wrangler = join(app, "node_modules", "wrangler", "bin", "wrangler.js");
const token = process.env.CLOUDFLARE_API_TOKEN ?? "";
const account = process.env.CLOUDFLARE_ACCOUNT_ID ?? "";

if (!DRY && (!token || !account)) {
  console.log("::notice title=Cloudflare staging skipped::Add the repository secrets CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID (see scripts/cf-staging.mjs for the token's permissions) to deploy each staging build to the edgepress-ci-staging Worker and test it on Cloudflare.");
  process.exit(0);
}
if (!existsSync(join(bundle, "edgepress-worker.mjs"))) { console.error("Build the release bundle first: node scripts/make-release-bundle.mjs"); process.exit(1); }

const env = { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" };
function wr(args, { capture = false, ok = false } = {}) {
  const r = spawnSync(process.execPath, [wrangler, ...args], { cwd: bundle, env, encoding: "utf8", stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit" });
  if (r.status !== 0 && !ok) { console.error(`wrangler ${args.join(" ")} failed\n${r.stdout ?? ""}${r.stderr ?? ""}`); process.exit(1); }
  return { status: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}
async function cf(path) {
  const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, { headers: { Authorization: `Bearer ${token}` } });
  const d = await res.json().catch(() => ({}));
  if (!res.ok || !d.success) throw new Error(`Cloudflare API ${path}: ${res.status} ${JSON.stringify(d.errors ?? d).slice(0, 300)}`);
  return d.result;
}

// ── Resources (only these names) ─────────────────────────
let dbId = "00000000-0000-4000-8000-000000000000";
let site = `https://${NAME}.example.workers.dev`;
if (!DRY) {
  const sub = (await cf(`/accounts/${account}/workers/subdomain`))?.subdomain;
  if (!sub) throw new Error("This account has no workers.dev subdomain yet: open Workers & Pages in the dashboard once to choose it.");
  site = `https://${NAME}.${sub}.workers.dev`;
  const dbs = JSON.parse(wr(["d1", "list", "--json"], { capture: true }).out.replace(/^[^[]*/, "") || "[]");
  if (dbs.some((d) => d.name === DB)) wr(["d1", "delete", DB, "-y"]);
  const created = wr(["d1", "create", DB], { capture: true }).out;
  dbId = /database_id"?\s*[:=]\s*"([0-9a-f-]{36})"/.exec(created)?.[1] ?? "";
  if (!dbId) { console.error(`Could not read the new database id:\n${created}`); process.exit(1); }
  const buckets = wr(["r2", "bucket", "list"], { capture: true }).out;
  if (!new RegExp(`(^|\\s|")${BUCKET}("|\\s|$)`, "m").test(buckets)) wr(["r2", "bucket", "create", BUCKET]);
}

const config = readFileSync(join(bundle, "wrangler.template.jsonc"), "utf8")
  .replace(/__NAME__/g, NAME).replace("__DB_NAME__", DB).replace("__DB_ID__", dbId)
  .replace("__BUCKET__", BUCKET).replace("__WORKERS_DEV__", "true").replace("__ROUTES__", "")
  .replace("__EXTRA_VARS__", ',\n    "EDGEPRESS_STAGING": "1",\n    "EDGEPRESS_OUTBOUND_HOSTS": "example.com",\n    "EDGEPRESS_E2E_FAULTS": "1"')
  .replace("__CRONS__", "[]").replace("__RL1__", "739101").replace("__RL2__", "739102"); // rate limit namespaces of its own
if (/"routes"|"route"|custom_domain/.test(config) || !config.includes(`"name": "${NAME}"`)) { console.error("Refusing: the staging config must not have routes or another name."); process.exit(1); }
writeFileSync(join(bundle, "wrangler.jsonc"), config);
if (DRY) { console.log(config); process.exit(0); }

// ── Deploy ───────────────────────────────────────────────
rmSync(join(bundle, ".dev.vars"), { force: true });
wr(["d1", "migrations", "apply", "APP_DB", "--remote"]);
wr(["deploy"]);
const setupToken = randomBytes(24).toString("hex");
const password = randomBytes(18).toString("base64url");
const secretsFile = join(bundle, ".staging-secrets.json");
writeFileSync(secretsFile, JSON.stringify({ ADMIN_SECRET: randomBytes(32).toString("hex"), SETUP_TOKEN: setupToken, CRON_SECRET: randomBytes(24).toString("hex"), SITE_URL: site }));
try { wr(["secret", "bulk", secretsFile]); } finally { rmSync(secretsFile, { force: true }); }

// ── Test it over the internet ────────────────────────────
let passed = 0, failed = 0;
const check = (name, okay, detail = "") => { if (okay) { passed++; console.log(`  ✓ ${name}`); } else { failed++; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`); } };
let cookie = "";
async function req(method, path, body, opts = {}) {
  const headers = { ...(body !== undefined && !(body instanceof FormData) ? { "Content-Type": "application/json" } : {}) };
  if (opts.auth !== false && cookie) headers.Cookie = cookie;
  const res = await fetch(site + path, { method, headers, body: body instanceof FormData ? body : body !== undefined ? JSON.stringify(body) : undefined, redirect: "manual", signal: AbortSignal.timeout(60_000) });
  const set = res.headers.get("set-cookie");
  if (set && opts.keep !== false && /edgepress_session=/.test(set)) cookie = /edgepress_session=[^;]+/.exec(set)[0];
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* html */ }
  return { status: res.status, headers: res.headers, text, json };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const anon = { auth: false, keep: false };

console.log(`▸ Cloudflare staging: ${site}`);
let fresh = null;
for (let i = 0; i < 30 && fresh?.json?.done !== false; i++) { fresh = await req("GET", "/api/setup").catch(() => null); if (fresh?.json?.done !== false) await wait(4000); }
check("the new deployment answers (fresh D1)", fresh?.json?.done === false, String(fresh?.status));
check("setup", (await req("POST", "/api/setup", { siteName: "EdgePress CI staging", password, setupToken })).json?.ok === true);
check("owner sign-in", (await req("POST", "/api/admin/login", { password })).json?.role === "super");
check("visitors are kept out (staging lock)", (await req("GET", "/en", undefined, anon)).status === 401);
const page = (await req("POST", "/api/admin/pages", { title: "Staging test", slug: "staging-test" })).json?.page;
const put = await req("PUT", `/api/admin/pages/${page?.id}`, { ...page, status: "published", blocks: [{ id: "b1", type: "header", data: { title: { en: "Hello from Cloudflare", fr: "" } } }] });
check("a page is saved and published in D1", put.status === 200);
check("the page renders on Cloudflare", (await req("GET", "/en/staging-test")).text.includes("Hello from Cloudflare"));
const fd = new FormData();
fd.append("file", new File([new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2"><rect width="2" height="2"/></svg>')], "dot.svg", { type: "image/svg+xml" }));
const item = (await req("POST", "/api/admin/media", fd)).json?.item;
const file = item?.url ? await req("GET", item.url) : null;
check("a file is stored in R2 and served", file?.status === 200 && file.text.includes("<rect"), String(file?.status));
const imp = await req("POST", "/api/admin/ai/import-url", { url: "https://example.com/", locale: "en", approveHosts: ["example.com"] });
check("outbound requests reach an approved site (redirects followed safely)", !/Invalid redirect value|Outbound requests are disabled/i.test(imp.text) && imp.status < 500, `${imp.status} ${imp.text.slice(0, 160)}`);
const sec = (await req("POST", "/api/admin/sections", { name: "Staging band", blocks: [{ id: "s1", type: "header", data: { title: { en: "Synced on Cloudflare", fr: "" } } }] })).json?.section;
const sp = (await req("POST", "/api/admin/pages", { title: "Synced", slug: "synced" })).json?.page;
await req("PUT", `/api/admin/pages/${sp?.id}`, { ...sp, status: "published", blocks: [{ id: "x", type: "synced", data: { ref: sec?.id } }] });
check("a synced section renders from D1", (await req("GET", "/en/synced")).text.includes("Synced on Cloudflare"));
await req("GET", "/api/e2e/fail");
await req("GET", "/en/e2e-fail");
let errs = [];
for (let i = 0; i < 10 && !(errs.some((e) => e.kind === "api") && errs.some((e) => e.kind === "page")); i++) { await wait(1500); errs = (await req("GET", "/api/admin/errors")).json?.errors ?? []; }
check("server errors are logged with their references", errs.some((e) => e.kind === "api") && errs.some((e) => e.kind === "page"), JSON.stringify(errs.map((e) => [e.kind, e.path])));
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
