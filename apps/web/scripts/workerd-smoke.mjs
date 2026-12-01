// Smoke test on the real Workers runtime (workerd, through `wrangler dev --local`) with a local D1 database and
// R2 bucket: the same release bundle users deploy, the same worker entry (staging lock, page cache, scheduled
// jobs). No Cloudflare account is needed or used.
//   node scripts/make-release-bundle.mjs && node scripts/workerd-smoke.mjs
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
const bundle = join(app, "release-bundle");
if (!existsSync(join(bundle, "edgepress-worker.mjs"))) { console.error("Build the release bundle first: node scripts/make-release-bundle.mjs"); process.exit(1); }
const PORT = Number(process.env.EP_WORKERD_PORT || 8787);
const B = `http://127.0.0.1:${PORT}`;
const wrangler = join(app, "node_modules", "wrangler", "bin", "wrangler.js");

let passed = 0, failed = 0;
const check = (name, ok, detail = "") => { if (ok) { passed++; console.log(`  ✓ ${name}`); } else { failed++; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`); } };

// A local-only config from the deploy template: no AI or Images (those are remote-only bindings).
const config = readFileSync(join(bundle, "wrangler.template.jsonc"), "utf8")
  .replace(/__NAME__/g, "edgepress-smoke").replace("__DB_NAME__", "edgepress-smoke").replace("__DB_ID__", "00000000-0000-4000-8000-000000000000")
  .replace("__BUCKET__", "edgepress-smoke-media").replace("__WORKERS_DEV__", "true").replace("__ROUTES__", "").replace("__EXTRA_VARS__", "")
  .replace("__CRONS__", '["*/15 * * * *", "17 3 * * *"]').replace("__RL1__", "91001").replace("__RL2__", "91002")
  .replace(/^\s*"ai": .*\n/m, "").replace(/^\s*"images": .*\n/m, "");
writeFileSync(join(bundle, "wrangler.jsonc"), config);
const secrets = {
  ADMIN_SECRET: "workerd-smoke-secret-not-for-production-123456",
  SETUP_TOKEN: "workerd-smoke-setup-token-not-for-production-1",
  CRON_SECRET: "workerd-smoke-cron-secret-not-for-production-12",
  SITE_URL: B,
  EDGEPRESS_INSECURE_HTTP: "1",
};
writeFileSync(join(bundle, ".dev.vars"), Object.entries(secrets).map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
rmSync(join(bundle, ".wrangler"), { recursive: true, force: true });

const run = (args) => {
  const r = spawnSync(process.execPath, [wrangler, ...args], { cwd: bundle, stdio: "inherit", env: { ...process.env, WRANGLER_SEND_METRICS: "false", CLOUDFLARE_API_TOKEN: "" } });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
run(["d1", "migrations", "apply", "APP_DB", "--local"]);

let cookie = "";
async function req(method, path, body, opts = {}) {
  const headers = { ...(body !== undefined && !(body instanceof FormData) ? { "Content-Type": "application/json" } : {}), ...(opts.headers ?? {}) };
  if (opts.auth !== false && cookie) headers.Cookie = cookie;
  const res = await fetch(B + path, { method, headers, body: body instanceof FormData ? body : body !== undefined ? JSON.stringify(body) : undefined, redirect: "manual", signal: AbortSignal.timeout(60_000) });
  const set = res.headers.get("set-cookie");
  if (set && opts.keep !== false && /edgepress_session=/.test(set)) cookie = /edgepress_session=[^;]+/.exec(set)[0];
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* html */ }
  return { status: res.status, headers: res.headers, text, json };
}

async function start(extraVars = []) {
  const server = spawn(process.execPath, [wrangler, "dev", "--local", "--port", String(PORT), "--ip", "127.0.0.1", "--test-scheduled", "--show-interactive-dev-session=false", ...extraVars.flatMap((v) => ["--var", v])], {
    cwd: bundle, env: { ...process.env, WRANGLER_SEND_METRICS: "false", CLOUDFLARE_API_TOKEN: "" }, stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  server.stdout.on("data", (d) => (log += d));
  server.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(`${B}/api/setup`, { signal: AbortSignal.timeout(5000) })).ok) return { server, log: () => log }; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
  server.kill("SIGTERM");
  console.error(log.slice(-4000));
  throw new Error("wrangler dev did not start");
}
const stop = async (s) => { s.server.kill("SIGTERM"); await new Promise((r) => setTimeout(r, 1500)); };

let current;
try {
  console.log("▸ workerd: site");
  current = await start();
  check("fresh install answers on workerd", (await req("GET", "/api/setup")).json?.done === false);
  check("setup", (await req("POST", "/api/setup", { siteName: "Workerd", password: "workerd-pw-1", setupToken: secrets.SETUP_TOKEN })).json?.ok === true);
  cookie = "";
  check("owner login", (await req("POST", "/api/admin/login", { password: "workerd-pw-1" })).json?.role === "super");
  const created = await req("POST", "/api/admin/pages", { slug: "edge-test", title: "Edge test" });
  const page = created.json?.page;
  check("page created in D1", created.status === 201 && !!page);
  const put = await req("PUT", `/api/admin/pages/${page.id}`, { ...page, status: "published", blocks: [{ id: "b1", type: "header", data: { title: { en: "First version", fr: "" } } }] });
  check("page published", put.status === 200);

  console.log("▸ workerd: page cache");
  const anon = { auth: false, keep: false };
  const one = await req("GET", "/en/edge-test", undefined, anon);
  const two = await req("GET", "/en/edge-test", undefined, anon);
  check("visitor page renders", one.status === 200 && one.text.includes("First version"));
  check("second visit served from the edge cache", one.headers.get("x-edgepress-cache") === "MISS" && two.headers.get("x-edgepress-cache") === "HIT", `${one.headers.get("x-edgepress-cache")} ${two.headers.get("x-edgepress-cache")}`);
  check("signed-in admin bypasses the cache", !(await req("GET", "/en/edge-test")).headers.get("x-edgepress-cache"));
  await req("PUT", `/api/admin/pages/${page.id}`, { ...page, status: "published", blocks: [{ id: "b1", type: "header", data: { title: { en: "Second version", fr: "" } } }] });
  await new Promise((r) => setTimeout(r, 3500)); // the generation is memoized for 3 s per isolate
  const three = await req("GET", "/en/edge-test", undefined, anon);
  check("a publish shows at once (new cache generation)", three.text.includes("Second version") && three.headers.get("x-edgepress-cache") === "MISS");
  check("query strings are never cached", !(await req("GET", "/en/edge-test?x=1", undefined, anon)).headers.get("x-edgepress-cache"));

  // After the cache checks: a visitor request here would fill the cache before them.
  console.log("▸ workerd: editor canvas");
  const draft = await req("PUT", `/api/admin/pages/${page.id}`, { intent: "draft", base: (await req("GET", "/api/admin/pages")).json.pages.find((p) => p.id === page.id).rev, blocks: [{ id: "b1", type: "header", data: { title: { en: "Working copy", fr: "" } } }] });
  check("a working copy is saved in D1", draft.status === 200 && draft.json?.hasDraft === true, String(draft.status));
  const canvas = await req("GET", `/en/admin/canvas/${page.id}`);
  check("the editor canvas renders the working copy on workerd", canvas.status === 200 && canvas.text.includes("data-ep-canvas") && canvas.text.includes("Working copy"));
  check("visitors still see the live page", !(await req("GET", "/en/edge-test", undefined, { auth: false, keep: false })).text.includes("Working copy"));
  await req("PUT", `/api/admin/pages/${page.id}`, { intent: "discard" });

  console.log("▸ workerd: records on D1");
  await req("POST", "/api/admin/content-types", { name: "Books", fields: [{ label: "Title", type: "text", required: true }] });
  for (let i = 0; i < 12; i++) await req("POST", "/api/admin/content-types/books/entries", { status: i % 3 ? "published" : "draft", data: { title: `Book ${i}` } });
  const pub = (await req("GET", "/api/content/books", undefined, anon)).json;
  check("Content API serves only published entries from the index", pub?.count === 8, JSON.stringify(pub?.count));

  console.log("▸ workerd: template files on R2");
  const fd = new FormData();
  fd.append("action", "asset");
  fd.append("file", new File([new TextEncoder().encode("body{color:#321}")], "site.css"));
  const asset = await req("POST", "/api/admin/import-template", fd);
  const css = asset.json?.url ? await req("GET", asset.json.url, undefined, anon) : null;
  check("template stylesheet stored in R2 and served as CSS", css?.status === 200 && css.text === "body{color:#321}" && (css.headers.get("content-type") ?? "").startsWith("text/css"));

  console.log("▸ workerd: WordPress import job on D1");
  const wxr = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:wp="http://wordpress.org/export/1.2/"><channel><wp:base_site_url>https://old.example.com</wp:base_site_url>${
    Array.from({ length: 40 }, (_, i) => `<item><title>WP ${i}</title><link>https://old.example.com/2020/01/wp-${i}/</link><content:encoded><![CDATA[<p>Body ${i}</p>]]></content:encoded><excerpt:encoded></excerpt:encoded><wp:post_name>wp-${i}</wp:post_name><wp:status>publish</wp:status><wp:post_type>post</wp:post_type></item>`).join("")
  }</channel></rss>`;
  const wfd = new FormData();
  wfd.append("action", "start");
  wfd.append("file", new File([new TextEncoder().encode(wxr)], "export.xml"));
  let job = (await req("POST", "/api/admin/import-wordpress", wfd)).json?.job;
  for (let i = 0; i < 20 && job && job.stage !== "done" && job.stage !== "failed"; i++) job = (await req("POST", "/api/admin/import-wordpress", { action: "step" })).json?.job;
  check("WordPress import job runs to the end on D1", job?.stage === "done" && job.summary?.posts?.created === 40, JSON.stringify(job?.error ?? job?.stage));
  const posts = (await req("GET", "/api/admin/posts")).json?.posts ?? [];
  const p7 = posts.find((p) => p.slug === "wp-7");
  check("old post address waits until the post is live", (await req("GET", "/2020/01/wp-7", undefined, anon)).status === 404);
  await req("PUT", `/api/admin/posts/${p7?.id}`, { status: "published" });
  const moved = await req("GET", "/2020/01/wp-7", undefined, anon);
  check("old post address goes to the live post in one hop", [301, 308].includes(moved.status) && (moved.headers.get("location") ?? "").endsWith("/en/blog/wp-7"), `${moved.status} ${moved.headers.get("location")}`);

  console.log("▸ workerd: scheduled jobs");
  const cron = await req("GET", `/__scheduled?cron=${encodeURIComponent("*/15 * * * *")}`, undefined, anon);
  check("15-minute scheduled jobs run", cron.status === 200);
  await new Promise((r) => setTimeout(r, 2000));
  check("no scheduled job failed", !/scheduled .* failed/.test(current.log()), current.log().match(/scheduled .* failed.*/)?.[0]);
  await stop(current);

  console.log("▸ workerd: staging lock");
  current = await start(["EDGEPRESS_STAGING:1"]);
  const locked = await req("GET", "/en/edge-test", undefined, anon);
  check("staging copy asks visitors to sign in", locked.status === 401 && locked.text.includes("Private staging site") && locked.headers.get("x-robots-tag") === "noindex, nofollow");
  cookie = "";
  check("admin sign-in reachable on staging", (await req("POST", "/api/admin/login", { password: "workerd-pw-1" })).json?.role === "super");
  const open = await req("GET", "/en/edge-test");
  check("signed-in team member sees the staging site, not indexed", open.status === 200 && open.text.includes("Second version") && open.headers.get("x-robots-tag") === "noindex, nofollow");
  check("a forged session cookie is refused", (await req("GET", "/en/edge-test", undefined, { auth: false, headers: { Cookie: "edgepress_session=eyJleHAiOjk5OTk5OTk5OTk5OTl9.forged" } })).status === 401);
} catch (error) {
  failed++;
  console.error(error);
  if (current) console.error(current.log().slice(-4000));
} finally {
  if (current) await stop(current);
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
