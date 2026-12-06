// Smoke test on the real Workers runtime (workerd, through `wrangler dev --local`) with a local D1 database and
// R2 bucket: the same release bundle users deploy, the same worker entry (staging lock, page cache, scheduled
// jobs). No Cloudflare account is needed or used.
//   node scripts/make-release-bundle.mjs && node scripts/workerd-smoke.mjs
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { startUpdateMock } from "./update-mock.mjs";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
const bundle = join(app, "release-bundle");
if (!existsSync(join(bundle, "edgepress-worker.mjs"))) { console.error("Build the release bundle first: node scripts/make-release-bundle.mjs"); process.exit(1); }
const PORT = Number(process.env.EP_WORKERD_PORT || 8787);
const B = `http://127.0.0.1:${PORT}`;
const wrangler = join(app, "node_modules", "wrangler", "bin", "wrangler.js");

let passed = 0, failed = 0;
const check = (name, ok, detail = "") => { if (ok) { passed++; console.log(`  ✓ ${name}`); } else { failed++; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`); } };

// 4.0 one-click update: a stand-in for GitHub and the Cloudflare API (the site reaches it only with the test switch).
const UPDATE_TOKEN = "workerd-smoke-cloudflare-token-0123456789";
const siteVersion = JSON.parse(readFileSync(join(app, "package.json"), "utf8")).version;
const mock = await startUpdateMock({ script: "edgepress-smoke", token: UPDATE_TOKEN, siteVersion });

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
  // The test fault routes (an API error and a page error) for the error log checks.
  EDGEPRESS_E2E_FAULTS: "1",
  EDGEPRESS_UPDATE_TEST_ORIGIN: mock.origin,
  // The version the mock's Cloudflare says this site is (4.1: the account is found by it).
  EDGEPRESS_UPDATE_TEST_VERSION_ID: "ver-old",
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

  console.log("▸ workerd: AI Studio clone (3.8)");
  const studioJob = (await req("POST", "/api/admin/studio/jobs", { action: "create", kind: "clone", title: "Clone smoke", source: "https://old.example" })).json?.job;
  check("a Studio job is recorded in D1", !!studioJob?.id);
  const svg = new FormData();
  svg.append("file", new File([new TextEncoder().encode('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4" onload="alert(1)"><rect width="4" height="4" fill="#123"/><script>alert(1)</script></svg>')], "logo.svg", { type: "image/svg+xml" }));
  const logo = (await req("POST", "/api/admin/media", svg)).json?.item;
  const logoFile = logo?.url ? await req("GET", logo.url, undefined, anon) : null;
  check("an SVG upload is cleaned and served from R2", !!logoFile && logoFile.status === 200 && (logoFile.headers.get("content-type") ?? "").startsWith("image/svg+xml") && !logoFile.text.includes("script") && !logoFile.text.includes("onload"));
  const cloned = await req("POST", "/api/admin/studio/clone/page", { jobId: studioJob?.id, locale: "en", page: { n: 1, slug: "cloned-smoke", title: "Cloned", blocks: [
    { type: "section", data: { html: '<div class="x"><svg viewBox="0 0 2 2"><circle cx="1" cy="1" r="1"/></svg><h2>Exact part</h2><script>bad()</script></div>', css: "body{background:red} .x{padding:7px}" } },
    { type: "pricing", data: { title: { en: "Plans", fr: "" }, plans: [{ name: { en: "Basic", fr: "" }, price: { en: "$9", fr: "" }, features: { en: "A\nB", fr: "" }, highlight: true }] } },
  ] } });
  check("a cloned page is saved as a draft", cloned.status === 200 && cloned.json?.slug === "cloned-smoke");
  const design = await req("POST", "/api/admin/studio/clone/design", { jobId: studioJob?.id, theme: { colors: { accent: "#d9822b" }, tokens: { container: "narrow" } }, brandName: "Smoke Bakery", chrome: { logo: logo?.url, headerLayout: "inline", footerStyle: "light" } });
  check("the cloned design is drafted", design.status === 200);
  await req("PUT", `/api/admin/pages/${cloned.json?.id}`, { intent: "publish" });
  const live = await req("GET", "/en/cloned-smoke", undefined, { auth: false, keep: false });
  check("an exact section renders scoped, with its drawing and without scripts", live.status === 200 && /\[data-ep-sec="[^"]+"\] \.x\{padding:7px\}/.test(live.text) && live.text.includes("<circle") && !live.text.includes("bad()") && !/(^|\})body\{background:red/.test(live.text));
  check("new blocks render on workerd", live.text.includes("Most popular") && live.text.includes("Basic"));
  const theme = await req("GET", "/theme.css", undefined, anon);
  check("Persian letters use Vazirmatn in the theme", theme.text.includes('"Vazirmatn"'));
  const logs = (await req("GET", `/api/admin/studio/jobs?id=${studioJob?.id}`)).json;
  check("the job lists the page it created", logs?.job?.results?.pages?.[0]?.slug === "cloned-smoke");

  console.log("▸ workerd: outbound requests (3.8.4)");
  // Cloudflare Workers refuse fetch's "error" redirect mode; every import, webhook and integration failed there.
  const imp = await req("POST", "/api/admin/ai/import-url", { url: "https://example.com/", locale: "en", approveHosts: ["example.com"] });
  check("an approved import reaches the network on workerd", !/Invalid redirect value/i.test(imp.text), imp.text.slice(0, 200));
  const ask = await req("POST", "/api/admin/ai/import-url", { url: "https://example.org/", locale: "en" });
  check("an address that is not approved yet asks for approval", ask.status === 403 && ask.json?.needsApproval === "example.org", ask.text.slice(0, 200));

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

  console.log("▸ workerd: error log (4.0)");
  const apiFail = await req("GET", "/api/e2e/fail", undefined, anon);
  const pageFail = await req("GET", "/en/e2e-fail", undefined, anon);
  check("an API error and a page error answer 500 on workerd", apiFail.status === 500 && pageFail.status === 500, `${apiFail.status} ${pageFail.status}`);
  let errs = [];
  for (let i = 0; i < 20 && !(errs.some((e) => e.kind === "api") && errs.some((e) => e.kind === "page")); i++) {
    errs = (await req("GET", "/api/admin/errors")).json?.errors ?? [];
    if (!errs.length) await new Promise((r) => setTimeout(r, 500));
  }
  check("server errors are logged in D1 with their reference (onRequestError on workerd)", errs.some((e) => e.kind === "api" && e.path === "/api/e2e/fail") && errs.some((e) => e.kind === "page" && e.path === "/en/e2e-fail" && e.ref), JSON.stringify(errs.map((e) => [e.kind, e.path, e.ref])));

  console.log("▸ workerd: synced sections and code snippets (4.0)");
  const sec = (await req("POST", "/api/admin/sections", { name: "Smoke band", blocks: [{ id: "x1", type: "header", data: { title: { en: "Band one", fr: "" } } }] })).json?.section;
  const sp = (await req("POST", "/api/admin/pages", { title: "Synced test", slug: "synced-test" })).json?.page;
  const spPut = await req("PUT", `/api/admin/pages/${sp?.id}`, { ...sp, status: "published", blocks: [{ id: "s1", type: "synced", data: { ref: sec?.id } }] });
  const s1 = await req("GET", "/en/synced-test", undefined, anon);
  check("a synced section renders for visitors on workerd (from D1)", !!sec?.id && spPut.status === 200 && s1.status === 200 && s1.text.includes("Band one"), `${spPut.status} ${s1.status}`);
  await req("GET", "/en/synced-test", undefined, anon);
  await req("PATCH", `/api/admin/sections/${sec.id}`, { draft: [{ id: sec.blocks[0].id, type: "header", data: { title: { en: "Band two", fr: "" } } }] });
  await new Promise((r) => setTimeout(r, 3500));
  check("a section's working copy is not shown to visitors", !(await req("GET", "/en/synced-test", undefined, anon)).text.includes("Band two"));
  await req("PATCH", `/api/admin/sections/${sec.id}`, { publish: true });
  await new Promise((r) => setTimeout(r, 3500));
  const s3 = await req("GET", "/en/synced-test", undefined, anon);
  check("publishing a section shows at once on cached pages (new cache generation)", s3.text.includes("Band two") && s3.headers.get("x-edgepress-cache") === "MISS", s3.headers.get("x-edgepress-cache"));
  const snip = await req("POST", "/api/admin/code-snippets", { name: "Smoke snippet", type: "js", code: "window.__smoke=1", placement: "body-end", enabled: true });
  await new Promise((r) => setTimeout(r, 3500));
  const s4 = await req("GET", "/en/synced-test", undefined, anon);
  check("a code snippet runs on the public site on workerd", snip.status === 201 && s4.text.includes("window.__smoke=1") && s4.headers.get("x-edgepress-cache") === "MISS");
  check("…and never in the editor canvas", !(await req("GET", `/en/admin/canvas/${sp.id}`)).text.includes("window.__smoke=1"));

  // 4.0 reviews on D1: a completed visit is reviewed, and approving it shows on a cached page at once.
  const allDays = Object.fromEntries(["0", "1", "2", "3", "4", "5", "6"].map((d) => [d, { start: "08:00", end: "20:00" }]));
  await req("POST", "/api/admin/booking", { enabled: true, slotMinutes: 60, timeZone: "UTC", days: allDays, maxAdvanceDays: 30, minNoticeMinutes: 0, askReview: true });
  const day = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const bk = (await req("POST", "/api/booking", { date: day, time: "10:00", name: "Smoke Customer", email: "smoke@example.com", locale: "en" }, anon)).json?.booking;
  await req("PATCH", "/api/admin/booking", { id: bk?.id, status: "completed" });
  const rlink = (await req("GET", `/api/admin/reviews?link=${bk?.id}`)).json?.url ?? "";
  const rpage = await req("GET", rlink.replace(/^https?:\/\/[^/]+/, ""), undefined, anon);
  check("a completed visit's review page opens on workerd", !!bk?.id && rpage.status === 200 && rpage.text.includes("<form"), `${rpage.status} ${rlink}`);
  const rv = await req("POST", "/api/reviews", { bookingId: bk?.id, t: rlink.split("t=")[1], rating: 5, text: "Smoke review words", name: "Smoke C.", consent: true }, anon);
  check("…the review is stored in D1, waiting", rv.status === 201 && (await req("GET", "/api/admin/reviews")).json?.reviews?.[0]?.status === "pending", String(rv.status));
  await req("PUT", `/api/admin/pages/${sp.id}`, { ...sp, status: "published", blocks: [{ id: "s1", type: "synced", data: { ref: sec?.id } }, { id: "tm", type: "testimonials", data: { title: { en: "Reviews", fr: "" }, source: "reviews", count: "4", minRating: "1", items: [] } }] });
  await new Promise((r) => setTimeout(r, 3500));
  await req("GET", "/en/synced-test", undefined, anon);
  check("…not on the site before approval", !(await req("GET", "/en/synced-test", undefined, anon)).text.includes("Smoke review words"));
  await req("PATCH", "/api/admin/reviews", { id: (await req("GET", "/api/admin/reviews")).json?.reviews?.[0]?.id, status: "approved" });
  // 4.1: no wait: the approval resets this isolate's generation memo (other isolates within a second).
  const s5 = await req("GET", "/en/synced-test", undefined, anon);
  check("…and shown on the cached page as soon as it is approved", s5.text.includes("Smoke review words") && s5.headers.get("x-edgepress-cache") === "MISS", s5.headers.get("x-edgepress-cache"));

  // 4.0 gift cards on D1: issued, spent twice at once (never more than is left), checked by a visitor.
  const gc = (await req("POST", "/api/admin/giftcards", { action: "issue", amount: 5000, currency: "usd" })).json?.card;
  const spends = await Promise.all([1, 2].map(() => req("POST", "/api/admin/giftcards", { action: "redeem", id: gc?.id, amount: 3000 })));
  const left = (await req("POST", "/api/giftcards", { code: gc?.code }, anon)).json;
  check("a gift card is issued and spent on D1, never below zero", !!gc?.code && spends.filter((r) => r.status === 200).length === 1 && left?.balance === 2000, `${spends.map((r) => r.status)} ${JSON.stringify(left)}`);

  console.log("▸ workerd: one-click update (Cloudflare API and GitHub stood in for)");
  const { runOneClickUpdate } = await import("../src/lib/update-client.ts");
  const upd = (extra = {}) => runOneClickUpdate({ token: UPDATE_TOKEN, base: B, headers: { Cookie: cookie }, checkBase: `${mock.origin}/route`, patience: 10, ...extra });
  const avail = (await req("GET", "/api/admin/update/run")).json;
  check("a toolkit site on D1 offers the one-click update", avail?.available === true, JSON.stringify(avail));
  const badToken = await req("POST", "/api/admin/update/run?step=plan", {}, { headers: { "X-EP-CF-Token": "wrong-token-0123456789abcdef" } });
  check("a token Cloudflare refuses is reported", badToken.status === 403 && /token/i.test(badToken.json?.error ?? ""), JSON.stringify(badToken.json));
  mock.state.attested = false;
  const unattested = await req("POST", "/api/admin/update/run?step=plan", {}, { headers: { "X-EP-CF-Token": UPDATE_TOKEN } });
  check("a package without a GitHub attestation is refused", unattested.status === 409 && /attestation/i.test(unattested.json?.error ?? ""), JSON.stringify(unattested.json));
  mock.state.attested = true;
  mock.state.signed = false;
  const unsigned = await req("POST", "/api/admin/update/run?step=plan", {}, { headers: { "X-EP-CF-Token": UPDATE_TOKEN } });
  check("…and one whose signature does not check out (4.1)", unsigned.status === 409 && /signature did not check out/i.test(unsigned.json?.error ?? ""), JSON.stringify(unsigned.json));
  mock.state.signed = true;
  const steps = [];
  const done = await upd({ onProgress: (p) => steps.push(p.step) }).then(() => true, (e) => String(e));
  check("the update runs through every step", done === true && ["plan", "download", "verify", "assets", "migrate", "upload", "trial", "check", "deploy", "confirm", "done"].every((s) => steps.includes(s)), `${done} ${steps.join(",")}`);
  check("…with the site's own bindings and secrets kept, and the checked files uploaded", mock.state.versionUploads.length === 1 && mock.state.errors.length === 0, mock.state.errors.join(" | "));
  check("…tried at 0 % before going to 100 %", JSON.stringify(mock.state.deployments.slice(1)) === JSON.stringify([[{ version_id: "ver-old", percentage: 100 }, { version_id: "ver-new", percentage: 0 }], [{ version_id: "ver-new", percentage: 100 }]]), JSON.stringify(mock.state.deployments));
  const after = (await req("GET", "/api/admin/update/run")).json;
  check("…the new database migration applied through the site's own binding, the bookmark kept", after?.run?.state === "live" && after.run.log.some((l) => l.msg.includes("0099_update_test.sql")) && after.run.bookmark === "bm-before-update", JSON.stringify(after?.run?.log));
  check("…and the token is not stored", !JSON.stringify(after).includes(UPDATE_TOKEN));
  check("…in this site's account, found by its running version, not the first account with a Worker of that name (4.1)", after?.run?.accountId === "acc-1" && !mock.state.errors.some((e) => e.includes("other account")), `${after?.run?.accountId} ${mock.state.errors.join(" | ")}`);
  const rb = await req("POST", "/api/admin/update/run?step=rollback", {}, { headers: { "X-EP-CF-Token": UPDATE_TOKEN } });
  check("Undo puts the previous version back", rb.json?.run?.state === "rolled-back" && JSON.stringify(mock.state.deployments.at(-1)) === JSON.stringify([{ version_id: "ver-old", percentage: 100 }]), JSON.stringify(rb.json));
  mock.state.newVersionAnswers = false;
  const failedRun = await upd().then(() => "went live", (e) => String(e));
  const afterFail = (await req("GET", "/api/admin/update/run")).json;
  check("a new version that answers wrongly never goes live: the previous one serves", /did not answer correctly/.test(failedRun) && afterFail?.run?.state === "aborted" && JSON.stringify(mock.state.deployments.at(-1)) === JSON.stringify([{ version_id: "ver-old", percentage: 100 }]) && !mock.state.deployments.slice(4).some((d) => d.some((v) => v.version_id === "ver-new" && v.percentage === 100)), `${failedRun} ${JSON.stringify(mock.state.deployments)}`);
  check("…and migrations are not applied twice", afterFail?.run?.log.some((l) => l.msg === "Database: already up to date"));
  const restored = await req("POST", "/api/admin/update/run?step=restore-db", { runId: afterFail?.run?.id }, { headers: { "X-EP-CF-Token": UPDATE_TOKEN } });
  check("the owner can also put the database back to the bookmark taken before the update (4.1)", restored.status === 200 && mock.state.dbRestored === "bm-before-update" && !!restored.json?.run?.dbRestoredAt, JSON.stringify(restored.json));
  check("…once", (await req("POST", "/api/admin/update/run?step=restore-db", { runId: afterFail?.run?.id }, { headers: { "X-EP-CF-Token": UPDATE_TOKEN } })).status === 409);
  mock.state.failRollback = true;
  const stuck = await upd().then(() => "went live", (e) => String(e));
  const afterStuck = (await req("GET", "/api/admin/update/run")).json;
  check("if Cloudflare refuses to put the previous version back, the owner is told, with what to do by hand (4.1)", /did not answer correctly/.test(stuck) && /Could not put EdgePress .* back/.test(stuck) && /Rollback/.test(stuck) && !/is serving again/.test(stuck) && afterStuck?.run?.state === "failed", `${stuck} ${afterStuck?.run?.state}`);
  mock.state.failRollback = false;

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
  await stop(current);

  // 4.1.1: a forgotten owner password, reset as the toolkit does it (a Worker secret with the hash of a one-time
  // token), on a staging copy so the lock is crossed too; the claim is stored in D1.
  console.log("▸ workerd: owner password reset");
  const resetToken = "workerd-reset-token-" + "x".repeat(30);
  const { createHash } = await import("node:crypto");
  current = await start(["EDGEPRESS_STAGING:1", `EDGEPRESS_OWNER_RESET:${Math.floor(Date.now() / 1000) + 1800}.${createHash("sha256").update(resetToken).digest("hex")}`]);
  check("the site tells the toolkit a reset is open", (await req("GET", "/api/admin/owner-reset", undefined, anon)).json?.open === true);
  const resetPage = await req("GET", "/en/admin/reset", undefined, anon);
  check("the reset page opens on a locked staging copy", resetPage.status === 200 && resetPage.text.includes("owner-reset"), String(resetPage.status));
  check("a wrong token is refused", (await req("POST", "/api/admin/owner-reset", { token: "y".repeat(50), password: "workerd-new-pw-1" }, anon)).status === 403);
  cookie = "";
  check("…an owner session from before the reset", (await req("POST", "/api/admin/login", { password: "workerd-pw-1" })).json?.role === "super" && (await req("GET", "/api/admin/security")).status === 200);
  const sessionBefore = cookie;
  const reset = await req("POST", "/api/admin/owner-reset", { token: resetToken, password: "workerd-new-pw-1" }, anon);
  check("the toolkit's token sets a new owner password", reset.status === 200 && reset.json?.ok === true && reset.json?.adminPath === "admin", reset.text.slice(0, 200));
  const stillIn = await req("GET", "/api/admin/security", undefined, { auth: false, keep: false, headers: { Cookie: sessionBefore } });
  check("…every earlier session is signed out", !!sessionBefore && stillIn.status === 401, String(stillIn.status));
  check("…once only (claimed in D1)", (await req("POST", "/api/admin/owner-reset", { token: resetToken, password: "workerd-new-pw-2" }, anon)).status === 409 && (await req("GET", "/api/admin/owner-reset", undefined, anon)).json?.open === false);
  cookie = "";
  check("…the old password no longer works", (await req("POST", "/api/admin/login", { password: "workerd-pw-1" }, anon)).status === 401);
  check("…the new one does", (await req("POST", "/api/admin/login", { password: "workerd-new-pw-1" })).json?.role === "super");
} catch (error) {
  failed++;
  console.error(error);
  if (current) console.error(current.log().slice(-4000));
} finally {
  if (current) await stop(current);
  mock.close();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
