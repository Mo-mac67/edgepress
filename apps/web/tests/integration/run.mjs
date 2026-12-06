/**
 * EdgePress integration API suite.
 *
 * Boots the app in filesystem-storage mode against a throwaway data dir and
 * exercises the real HTTP surface end to end: first-run setup, auth, pages,
 * legal pages, Content API + API keys, forms (including the concurrent-write
 * race regression), leads, backup/restore, i18n + RTL, custom code injection,
 * header override, event sharding and rate limiting.
 *
 * No AI calls — everything here runs anywhere (CI included) with zero keys.
 *
 *   node tests/integration/run.mjs        (exits non-zero on any failure)
 */
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Random-ish port so a zombie server from an aborted run can never interfere.
const PORT = Number(process.env.EP_TEST_PORT || 3400 + (process.pid % 250)); // below 3659, which Next.js refuses (reserved)
const B = `http://localhost:${PORT}`;
const DATA_DIR = mkdtempSync(join(tmpdir(), "ep-int-"));
const FETCH_TIMEOUT = 45_000; // no request may hang the suite
const fetchT = (url, init = {}) => fetch(url, { ...init, signal: AbortSignal.timeout(FETCH_TIMEOUT) });

let passed = 0;
let failed = 0;
const fails = [];
function check(name, ok, detail = "") {
  if (ok) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    fails.push(name);
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

let cookie = "";
async function api(method, path, body, opts = {}) {
  const headers = { "Content-Type": "application/json", ...(opts.headers ?? {}) };
  if (opts.auth !== false && cookie) headers.Cookie = cookie;
  const res = await fetchT(B + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const setCookie = res.headers.get("set-cookie");
  if (setCookie && opts.keepCookie !== false) cookie = setCookie.split(";")[0];
  const raw = await res.text();
  let json = null;
  try {
    json = JSON.parse(raw);
  } catch {
    /* html */
  }
  return { status: res.status, json, raw };
}

async function waitReady(timeoutMs = 180_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetchT(`${B}/api/setup`);
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error("server did not become ready");
}

async function main() {
  const appDir = join(import.meta.dirname, "..", "..");
  const env = { ...process.env, EDGEPRESS_STORAGE: "fs", DATA_DIR, ADMIN_SECRET: "integration-secret-not-for-production-12345", SETUP_TOKEN: "integration-setup-token-not-for-production-12345", EDGEPRESS_INSECURE_HTTP: "1", EDGEPRESS_TRUST_PROXY:"1", RESEND_API_KEY:"", NEXT_TELEMETRY_DISABLED: "1" };

  // CI runners are slow at dev-mode per-route compilation (each API route
  // compiles on first hit — 40+ routes made the suite crawl). There we build
  // once and run the production server; locally dev mode keeps iteration fast.
  const prod = !!process.env.CI || process.argv.includes("--prod");
  if (prod && !process.argv.includes("--no-build")) {
    console.log("▸ production build for the test server…");
    const { execSync } = await import("node:child_process");
    execSync("npm run build", { cwd: appDir, env, stdio: "inherit" });
  }

  console.log(`▸ booting app (fs storage, ${prod ? "next start" : "next dev"}) on :${PORT}…`);
  const command = prod ? ["start"] : ["dev", "--webpack"];
  const server = spawn(process.execPath, [join(appDir, "node_modules", "next", "dist", "bin", "next"), ...command, "-p", String(PORT)], {
    cwd: appDir,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let serverLog = "";
  server.stdout.on("data", (d) => (serverLog += d));
  server.stderr.on("data", (d) => (serverLog += d));

  try {
    await waitReady();

    // ── First-run setup & auth ─────────────────────────────
    console.log("▸ setup & auth");
    check("fresh install reports done:false", (await api("GET", "/api/setup")).json?.done === false);
    check("setup rejects short passwords", (await api("POST", "/api/setup", { siteName: "T", password: "123", setupToken:env.SETUP_TOKEN })).status === 422);
    check("setup succeeds", (await api("POST", "/api/setup", { siteName: "Integration", password: "integration-pw", setupToken:env.SETUP_TOKEN })).json?.ok === true);
    check("setup cannot run twice", (await api("POST", "/api/setup", { siteName: "X", password: "hijack-pw", setupToken:env.SETUP_TOKEN })).status === 409);
    cookie = "";
    check("admin API requires auth", (await api("GET", "/api/admin/pages")).status === 401);
    check("wrong password rejected", (await api("POST", "/api/admin/login", { password: "nope-nope" })).status === 401);
    const login = await api("POST", "/api/admin/login", { password: "integration-pw" });
    check("owner login returns role super", login.json?.role === "super");

    // ── Pages lifecycle ────────────────────────────────────
    console.log("▸ pages");
    const created = await api("POST", "/api/admin/pages", { slug: "int-test", title: "Integration Page" });
    check("page create", created.status === 201);
    const page = created.json.page;
    check("draft page hidden from visitors", (await fetchT(`${B}/en/int-test`)).status === 404);
    const put = await api("PUT", `/api/admin/pages/${page.id}`, { ...page, status: "published", blocks: [{ id: "b1", type: "header", data: { title: { en: "Live Header", fr: "" } } }] });
    check("page publish", put.status === 200);
    const pub = await (await fetchT(`${B}/en/int-test`)).text();
    check("published page renders content", pub.includes("Live Header"));

    const htmlPage = await api("POST", "/api/admin/pages", {
      slug: "html-isolation",
      title: "HTML isolation check",
      rawHtml: "<!doctype html><html><head><title>Sample document</title></head><body><p>Static preview</p></body></html>",
    });
    check("HTML document remains editable as source", htmlPage.status === 201 && htmlPage.json?.page?.mode === "html");
    if (htmlPage.json?.page?.id) {
      const publish = await api("PUT", "/api/admin/pages/" + htmlPage.json.page.id, { status: "published" });
      check("static HTML document can publish", publish.status === 200);
      const read = await fetchT(B + "/en/html-isolation");
      const markup = await read.text();
      const frame = /<iframe[^>]*title="HTML isolation check"[^>]*>/.exec(markup)?.[0] ?? "";
      const sandbox = /sandbox="([^"]*)"/.exec(frame)?.[1];
      check("public raw document frame runs no scripts and has no site access", read.ok && sandbox !== undefined && !/allow-scripts|allow-same-origin|allow-forms/.test(sandbox));
      check("public raw document links open the page, not the site inside its frame", /allow-top-navigation-by-user-activation/.test(sandbox ?? "") && /&lt;base target=&quot;_top&quot;&gt;|<base target="_top">/.test(markup));
      // The editor shows HTML pages on its canvas: scripts and links off there too.
      const editor = await fetchT(B + "/en/admin/canvas/" + htmlPage.json.page.id, { headers: { Cookie: cookie } });
      const editorMarkup = await editor.text();
      check("editor raw document frame has an empty sandbox", editor.ok && /<iframe[^>]*sandbox=""[^>]*title="HTML isolation check"/.test(editorMarkup));
    }

    // ── 3.7 working copy: edits never reach visitors before Publish ──
    console.log("▸ working copy and publish");
    const wc = (await api("POST", "/api/admin/pages", { slug: "wc-test", title: "Working copy" })).json.page;
    const block = (title) => [{ id: "h1", type: "header", data: { title: { en: title, fr: "" }, subtitle: { en: "", fr: "" } } }];
    let r = await api("PUT", `/api/admin/pages/${wc.id}`, { intent: "publish", blocks: block("First live") });
    check("publish puts a page live", r.status === 200 && r.json?.live === true && (await (await fetchT(`${B}/en/wc-test`)).text()).includes("First live"));
    let rev = r.json.rev;
    r = await api("PUT", `/api/admin/pages/${wc.id}`, { intent: "draft", base: rev, blocks: block("Second draft") });
    check("a draft save keeps a working copy", r.status === 200 && r.json?.hasDraft === true && r.json?.page?.blocks?.[0]?.data?.title?.en === "Second draft");
    const visitor = await (await fetchT(`${B}/en/wc-test`)).text();
    check("visitors still see the live version", visitor.includes("First live") && !visitor.includes("Second draft"));
    check("a stale save is refused, not overwritten", (await api("PUT", `/api/admin/pages/${wc.id}`, { intent: "draft", base: rev, blocks: block("Lost update") })).status === 409);
    rev = r.json.rev;
    check("the working copy is listed as unpublished changes", (await api("GET", "/api/admin/pages")).json.pages.find((p) => p.id === wc.id)?.staged?.blocks?.[0]?.data?.title?.en === "Second draft");
    r = await api("PUT", `/api/admin/pages/${wc.id}`, { intent: "publish", base: rev });
    check("publish puts the working copy live", r.status === 200 && r.json?.hasDraft === false && (await (await fetchT(`${B}/en/wc-test`)).text()).includes("Second draft"));
    rev = r.json.rev;
    await api("PUT", `/api/admin/pages/${wc.id}`, { intent: "draft", base: rev, blocks: block("Thrown away") });
    r = await api("PUT", `/api/admin/pages/${wc.id}`, { intent: "discard" });
    check("discard drops the working copy", r.json?.hasDraft === false && r.json?.page?.blocks?.[0]?.data?.title?.en === "Second draft");
    r = await api("PUT", `/api/admin/pages/${wc.id}`, { intent: "unpublish" });
    check("unpublish takes the page offline", r.json?.live === false && (await fetchT(`${B}/en/wc-test`)).status === 404);
    await api("PUT", `/api/admin/pages/${wc.id}`, { intent: "publish" });

    // The editor canvas: admins only, never the site's custom code.
    await api("POST", "/api/admin/theme", { action: "code", customBodyHtml: "<script>window.__epCustom=1</script><!--EP-CUSTOM-CODE-->" });
    check("custom code runs on the public site", (await (await fetchT(`${B}/en/wc-test`)).text()).includes("EP-CUSTOM-CODE"));
    const canvasRes = await fetchT(`${B}/en/admin/canvas/${wc.id}`, { headers: { Cookie: cookie } });
    const canvasHtml = await canvasRes.text();
    check("the editor canvas renders the page for admins", canvasRes.ok && canvasHtml.includes("data-ep-canvas") && canvasHtml.includes("Second draft"));
    check("…without the site's custom code", !canvasHtml.includes("EP-CUSTOM-CODE"));
    check("the canvas is not public", (await fetchT(`${B}/en/admin/canvas/${wc.id}`)).status === 404);
    await api("POST", "/api/admin/theme", { action: "code", customBodyHtml: "" });

    // Design draft: Appearance changes are previewed first and published on purpose.
    const themeNow = (await api("GET", "/api/admin/theme")).json.theme;
    const cssBefore = await (await fetchT(`${B}/theme.css`)).text();
    const accent = themeNow.colors.accent === "#ab12cd" ? "#cd12ab" : "#ab12cd";
    r = await api("POST", "/api/admin/theme", { action: "draft", theme: { ...themeNow, colors: { ...themeNow.colors, accent } } });
    check("a design draft is saved", r.status === 200 && !!r.json?.draft);
    check("…and visitors keep the current design", (await (await fetchT(`${B}/theme.css`)).text()) === cssBefore);
    const draftCanvas = await (await fetchT(`${B}/en/admin/canvas/${wc.id}?design=draft`, { headers: { Cookie: cookie } })).text();
    check("the canvas previews the drafted design", draftCanvas.includes(accent));
    check("publishing the design puts it live", (await api("POST", "/api/admin/theme", { action: "publish" })).status === 200 && (await (await fetchT(`${B}/theme.css`)).text()).includes(accent));
    check("the previous design can be restored", (await api("POST", "/api/admin/theme", { action: "undo" })).status === 200 && !(await (await fetchT(`${B}/theme.css`)).text()).includes(accent));

    // ── Template ZIP import (server side: files and pages) ──
    console.log("▸ template import");
    const upload = async (path, name, bytes, fields = {}) => {
      const fd = new FormData();
      fd.append("file", new File([bytes], name));
      for (const [k, v] of Object.entries(fields)) fd.append(k, v);
      const res = await fetchT(B + path, { method: "POST", body: fd, headers: { Cookie: cookie } });
      return { status: res.status, json: await res.json().catch(() => null) };
    };
    const css = await upload("/api/admin/import-template", "site.css", new TextEncoder().encode("body{color:#123}"), { action: "asset" });
    check("template stylesheet stored under its hash", css.status === 201 && /^\/api\/template-asset\/[0-9a-f]{32}\.css$/.test(css.json?.url ?? ""));
    const served = await fetchT(B + css.json?.url);
    check("template stylesheet served as CSS, readable from the page frame", served.ok && (served.headers.get("content-type") ?? "").startsWith("text/css") && served.headers.get("access-control-allow-origin") === "*" && (await served.text()) === "body{color:#123}");
    check("template script files are refused", (await upload("/api/admin/import-template", "app.js", new TextEncoder().encode("alert(1)"), { action: "asset" })).status === 415);
    check("template asset names cannot reach other storage", (await fetchT(B + "/api/template-asset/..%2Fadmin-config.json")).status === 404);
    const tpl = await api("POST", "/api/admin/import-template", { action: "pages", locale: "en", name: "int", pages: [
      { title: "Tpl home", slug: "tpl-home", html: `<!doctype html><html><head><link rel="stylesheet" href="${css.json?.url}"></head><body><a href="__EP_PAGE_1__">next</a></body></html>` },
      { title: "Tpl next", slug: "tpl-next", html: "<!doctype html><html><body><a href=\"__EP_PAGE_0__\">back</a></body></html>" },
    ] });
    check("template pages created as drafts", tpl.status === 200 && tpl.json?.pages?.length === 2);
    const tplPages = (await api("GET", "/api/admin/pages")).json.pages.filter((p) => p.slug.startsWith("tpl-"));
    check("links between template pages point at the new pages", tplPages.some((p) => p.rawHtml?.includes('href="/en/tpl-next"')) && tplPages.every((p) => p.status === "draft"));

    // ── WordPress import job (server side, resumable) ──────
    console.log("▸ wordpress import job");
    const wxr = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:wp="http://wordpress.org/export/1.2/"><channel><wp:base_site_url>https://old.example.com</wp:base_site_url>${
      Array.from({ length: 30 }, (_, i) => `<item><title>WP ${i}</title><link>https://old.example.com/wp-${i}/</link><content:encoded><![CDATA[<p>Body ${i}</p>]]></content:encoded><excerpt:encoded></excerpt:encoded><wp:post_name>wp-${i}</wp:post_name><wp:status>publish</wp:status><wp:post_type>page</wp:post_type></item>`).join("")
    }</channel></rss>`;
    const started = await upload("/api/admin/import-wordpress", "export.xml", new TextEncoder().encode(wxr), { action: "start" });
    check("WordPress import starts as a job", started.status === 200 && started.json?.job?.stage === "content" && started.json?.job?.total === 30);
    let job = started.json?.job;
    for (let i = 0; i < 20 && job && job.stage !== "done" && job.stage !== "failed"; i++) job = (await api("POST", "/api/admin/import-wordpress", { action: "step" })).json?.job;
    check("WordPress import job finishes in steps", job?.stage === "done" && job?.summary?.pages?.created === 30, JSON.stringify(job?.error ?? job?.stage));
    check("WordPress job status readable after a reload", (await api("GET", "/api/admin/import-wordpress?job=1")).json?.job?.stage === "done");
    const wpPages = (await api("GET", "/api/admin/pages")).json.pages.filter((p) => /^wp-\d+$/.test(p.slug));
    check("WordPress pages imported as drafts", wpPages.length === 30 && wpPages.every((p) => p.status === "draft"));
    const early = await fetchT(B + "/wp-3", { redirect: "manual" });
    check("an old address waits until its page is live", early.status === 404, String(early.status));
    const wp3 = wpPages.find((p) => p.slug === "wp-3");
    await api("PUT", `/api/admin/pages/${wp3.id}`, { status: "published" });
    const later = await fetchT(B + "/wp-3", { redirect: "manual" });
    check("an old address goes to the live page in one hop", [301, 308].includes(later.status) && later.headers.get("location")?.endsWith("/en/wp-3"), `${later.status} ${later.headers.get("location")}`);

    const trackingSettings = await api("POST", "/api/admin/seo", { seo: { gtmId: "GTM-FIXTURE", googleVerification: "integration-verification" } });
    check("owner can retain legacy tracking settings", trackingSettings.status === 200);
    const publicMeta = await (await fetchT(B + "/en")).text();
    const adminMarkup = await (await fetchT(B + "/en/admin", { headers: { Cookie: cookie } })).text();
    check("SEO verification is still rendered", publicMeta.includes("integration-verification"));
    check("stored tracking IDs never emit a script on public or admin pages", !publicMeta.includes("GTM-FIXTURE") && !adminMarkup.includes("googletagmanager.com/gtm.js"));


    // ── Legal pages ────────────────────────────────────────
    console.log("▸ legal pages");
    const pages = (await api("GET", "/api/admin/pages")).json.pages;
    check("privacy/terms seeded as system pages", pages.some((p) => p.slug === "privacy" && p.system) && pages.some((p) => p.slug === "terms"));
    check("/en/privacy renders", (await (await fetchT(`${B}/en/privacy`)).text()).includes("Privacy notice"));

    // ── Content types + Content API + API keys ────────────
    console.log("▸ content API");
    await api("POST", "/api/admin/content-types", { name: "Books", fields: [{ label: "Title", type: "text", required: true }] });
    await api("POST", "/api/admin/content-types/books/entries", { status: "published", data: { title: "Dune" } });
    await api("POST", "/api/admin/content-types/books/entries", { status: "draft", data: { title: "Secret" } });
    const pubApi = (await api("GET", "/api/content/books", null, { auth: false })).json;
    check("public content API returns published only", pubApi.count === 1 && pubApi.entries[0].title === "Dune");
    check("drafts require an API key", (await api("GET", "/api/content/books?status=all", null, { auth: false })).status === 401);
    const key = (await api("POST", "/api/admin/api-keys", { label: "ci", scopes:["draft:books"] })).json.token;
    const withKey = await fetchT(`${B}/api/content/books?status=all`, { headers: { Authorization: `Bearer ${key}` } });
    check("API key unlocks drafts", (await withKey.json()).count === 2);

    // ── Forms + the concurrent-write race regression ──────
    console.log("▸ forms & race safety");
    await api("POST", "/api/admin/forms", { name: "Contact", fields: [{ label: "Name", type: "text", required: true }, { label: "Message", type: "textarea" }] });
    check("public submit works", (await api("POST", "/api/forms/contact", { name: "Alice", message: "hi" }, { auth: false })).status === 201);
    check("missing required field rejected", (await api("POST", "/api/forms/contact", { message: "no name" }, { auth: false })).status === 422);
    check("honeypot pretends success", (await api("POST", "/api/forms/contact", { name: "Bot", _hp: "x" }, { auth: false })).json?.ok === true);
    // Distinct client IPs so the per-IP rate limit (correctly) doesn't
    // interfere — this measures store concurrency, like real-world traffic.
    const racerResults = await Promise.all(
      [...Array(10)].map((_, i) => api("POST", "/api/forms/contact", { name: `Racer ${i}` }, { auth: false, headers: { "x-real-ip": `10.1.0.${i + 1}` } })),
    );
    check("all concurrent submits accepted", racerResults.every((r) => r.status === 201));
    const subs = (await api("GET", "/api/admin/forms/contact/submissions")).json.submissions;
    check("10 CONCURRENT submissions all stored (lost-update regression)", subs.filter((s) => s.data.name?.startsWith("Racer")).length === 10, `got ${subs.length}`);
    const spamRes = await api("POST", "/api/forms/contact", { name: "Spammy", message: "viagra casino http://a.example http://b.example backlink seo service" }, { auth: false, headers: { "x-real-ip": "10.2.0.1" } });
    check("spammy submission accepted but flagged", spamRes.status === 201 && (await api("GET", "/api/admin/forms/contact/submissions")).json.submissions.some((s) => s.data.name === "Spammy" && s.spam));
    check("CSV export includes rows", (await api("GET", "/api/admin/forms/contact/submissions?format=csv")).raw.includes("Alice"));

    // ── Leads race regression ──────────────────────────────
    console.log("▸ leads");
    await Promise.all(
      [...Array(8)].map((_, i) =>
        api(
          "POST",
          "/api/leads",
          { name: `Lead ${i}`, phone: "4165551212", email: `lead${i}@gmail.com`, city: "Toronto", projectType: "renovation", locale: "en" },
          { auth: false, headers: { "x-real-ip": `10.3.0.${i + 1}` } },
        ),
      ),
    );
    const leads = (await api("GET", "/api/leads")).json.leads ?? (await api("GET", "/api/leads")).json;
    const leadCount = Array.isArray(leads) ? leads.length : leads.leads?.length;
    check("8 CONCURRENT leads all stored (lost-update regression)", leadCount === 8, `got ${leadCount}`);

    const ownerCookie = cookie;
    const staff = await api("POST", "/api/admin/users", { action: "add", label: "report-reviewer", password: "integration-staff-password" });
    const staffId = staff.json?.users?.find(user => user.label === "report-reviewer")?.id;
    check("owner can grant overview by stable staff ID", (await api("POST", "/api/admin/tab-permissions", { id: staffId, tabs: ["overview"] })).status === 200);
    const staffLogin = await api("POST", "/api/admin/login", { username: "report-reviewer", password: "integration-staff-password" }, { auth: false });
    check("overview-only staff can log in", staffLogin.json?.role === "admin");
    const overview = await (await fetchT(`${B}/en/admin`, { headers: { Cookie: cookie } })).text();
    const report = await (await fetchT(`${B}/en/admin/report`, { headers: { Cookie: cookie } })).text();
    check("overview-only dashboard does not serialize lead records", overview.includes("Page views") && !overview.includes("lead0@example.com"));
    check("overview-only report omits individual leads", report.includes("Analytics report") && !report.includes("Recent leads"));
    const staffCookie = cookie;
    cookie = ownerCookie;
    await api("POST", "/api/admin/tab-permissions", { id: staffId, tabs: ["leads"] });
    cookie = staffCookie;
    check("leads staff can read leads but cannot open bookings", (await api("GET", "/api/leads")).status === 200 && (await api("GET", "/api/admin/booking")).status === 401);
    cookie = ownerCookie;

    // ── Backup / restore ───────────────────────────────────
    console.log("▸ backup & restore");
    const backup = (await api("GET", "/api/admin/backup")).json;
    check("backup exports documents", Object.keys(backup.docs ?? {}).length > 3);
    // Administration › Data (its route was missing from releases until 3.7.0: a .gitignore rule hid it).
    const dataStatus = await api("GET", "/api/admin/data");
    check("data health route answers the owner", dataStatus.status === 200 && Array.isArray(dataStatus.json?.collections), `status ${dataStatus.status}`);
    check("type delete needs a fresh password", (await api("DELETE", "/api/admin/content-types/books")).json?.reauth === true);
    const reauth = { headers: { "x-edgepress-password": "integration-pw" } };
    await api("DELETE", "/api/admin/content-types/books", null, reauth);
    check("type deleted", (await api("GET", "/api/content/books", null, { auth: false })).status === 404);
    check("restore needs a fresh password", (await api("POST", "/api/admin/backup", backup)).status === 401);
    const restore = await api("POST", "/api/admin/backup", backup, reauth);
    check("restore succeeds", restore.json?.ok === true);
    check("restored content serves again", (await api("GET", "/api/content/books", null, { auth: false })).json?.count === 1);

    // ── i18n + RTL ─────────────────────────────────────────
    console.log("▸ i18n & RTL");
    const settings = (await api("GET", "/api/admin/settings")).json.settings;
    await api("POST", "/api/admin/settings", { settings: { ...settings, locales: ["en", "fr", "fa"] } });
    check("new locale routes after adding", (await fetchT(`${B}/fa`)).status === 200);
    check("unconfigured locale 404s", (await fetchT(`${B}/de`)).status === 404);
    check("RTL locale renders dir=rtl", /<html[^>]*dir="rtl"/.test(await (await fetchT(`${B}/fa`)).text()));
    check("LTR locale renders dir=ltr", /<html[^>]*dir="ltr"/.test(await (await fetchT(`${B}/en`)).text()));

    // ── Custom code + header override ──────────────────────
    console.log("▸ custom code & chrome overrides");
    const theme = (await api("GET", "/api/admin/theme")).json.theme;
    await api("POST", "/api/admin/theme", { theme: { ...theme, customCss: ".ci-marker{color:red}", customBodyHtml: '<script id="ci-from-theme-file"></script>' } });
    check("custom CSS served via /theme.css", (await (await fetchT(`${B}/theme.css`)).text()).includes(".ci-marker"));
    // 4.1: a whole theme (e.g. an imported theme file) never brings code; code is saved on its own, by the owner.
    check("a saved theme cannot bring code with it", !(await (await fetchT(`${B}/en`)).text()).includes("ci-from-theme-file"));
    await api("POST", "/api/admin/theme", { action: "code", customBodyHtml: '<script id="ci-inject"></script>' });
    check("owner-saved custom code renders as written", (await (await fetchT(`${B}/en`)).text()).includes('<script id="ci-inject"'));
    {
      // A theme whose code no longer matches its owner signature (here: restored from an edited backup) is sanitized.
      const dump = (await api("GET", "/api/admin/backup")).json;
      const t = dump.docs["cms-theme.json"];
      if (t) { t.customBodyHtml = '<script id="ci-forged"></script>'; delete dump.manifest; }
      await api("POST", "/api/admin/backup", dump, { headers: { "x-edgepress-password": "integration-pw" } });
      check("unsigned custom code is not executed", !(await (await fetchT(`${B}/en`)).text()).includes('<script id="ci-forged"'));
      await api("POST", "/api/admin/theme", { theme: { ...theme, customCss: ".ci-marker{color:red}" } });
      await api("POST", "/api/admin/theme", { action: "code", customBodyHtml: "" });
    }
    const s2 = (await api("GET", "/api/admin/settings")).json.settings;
    await api("POST", "/api/admin/settings", { settings: { ...s2, customHeaderHtml: '<div id="ci-header">X</div>' } });
    check("header override replaces built-in", (await (await fetchT(`${B}/en`)).text()).includes('id="ci-header"'));
    await api("POST", "/api/admin/settings", { settings: { ...s2, customHeaderHtml: "" } });
    check("clearing override restores built-in", !(await (await fetchT(`${B}/en`)).text()).includes('id="ci-header"'));

    // ── Event sharding ─────────────────────────────────────
    console.log("▸ analytics events");
    await api("POST", "/api/track", { type: "pageview", path: "/en", locale: "en", sessionId: "ci" }, { auth: false });
    const files = readdirSync(DATA_DIR);
    check("events write to weekly shard, not a global doc", files.some((f) => f.startsWith("events-w-")) && !files.includes("events.json"));

    // ── Publishing workflow: schedule / trash / duplicate / preview ──
    console.log("▸ publishing workflow");
    const past = new Date(Date.now() - 60_000).toISOString();
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const schedPage = (await api("POST", "/api/admin/pages", { slug: "sched-test", title: "Scheduled" })).json.page;
    await api("PUT", `/api/admin/pages/${schedPage.id}`, { ...schedPage, status: "draft", publishAt: future, blocks: [{ id: "s1", type: "header", data: { title: { en: "Sched Header", fr: "" } } }] });
    check("future-scheduled draft stays hidden", (await fetchT(`${B}/en/sched-test`)).status === 404);
    await api("PUT", `/api/admin/pages/${schedPage.id}`, { publishAt: past });
    check("past-scheduled draft is live (no cron)", (await (await fetchT(`${B}/en/sched-test`)).text()).includes("Sched Header"));

    const dup = await api("POST", `/api/admin/pages/${schedPage.id}/duplicate`);
    check("duplicate creates a -copy draft", dup.status === 201 && dup.json.page.slug.includes("copy") && dup.json.page.status === "draft");

    const draftPage = (await api("POST", "/api/admin/pages", { slug: "preview-test", title: "Preview" })).json.page;
    await api("PUT", `/api/admin/pages/${draftPage.id}`, { ...draftPage, blocks: [{ id: "p1", type: "header", data: { title: { en: "Preview Header", fr: "" } } }] });
    const pl = (await api("GET", `/api/admin/pages/${draftPage.id}/preview-link`)).json;
    check("preview link issued for draft", typeof pl?.token === "string" && pl.token.length >= 10);
    const previewHtml = await (await fetchT(`${B}/en/${pl.path.replace(/^\//, "")}`)).text();
    check("preview token shows draft to logged-out visitor", previewHtml.includes("Preview Header") && previewHtml.includes("Preview of the version shared"));
    // 4.1: the shared link keeps showing the version that was shared, whatever is edited afterwards.
    await api("PUT", `/api/admin/pages/${draftPage.id}`, { intent: "draft", blocks: [{ id: "p1", type: "header", data: { title: { en: "Edited After Sharing", fr: "" } } }] });
    const laterHtml = await (await fetchT(`${B}/en/${pl.path.replace(/^\//, "")}`)).text();
    check("a shared preview link stays pinned to the shared version (4.1)", laterHtml.includes("Preview Header") && !laterHtml.includes("Edited After Sharing"));
    const forged = pl.token.split("."); forged[1] = "AAAAAAAAAAAA";
    check("…and a pin cannot be swapped in the link", (await fetchT(`${B}/en/preview-test?preview=${forged.join(".")}`)).status === 404);
    check("wrong preview token stays hidden", (await fetchT(`${B}/en/preview-test?preview=not-the-token`)).status === 404);

    await api("DELETE", `/api/admin/pages/${draftPage.id}`);
    const afterTrash = (await api("GET", "/api/admin/pages")).json.pages.find((p) => p.id === draftPage.id);
    check("delete soft-trashes (restorable)", afterTrash?.trashed === true);
    await api("PUT", `/api/admin/pages/${draftPage.id}`, { trashed: false });
    check("restore clears the trashed flag", !(await api("GET", "/api/admin/pages")).json.pages.find((p) => p.id === draftPage.id)?.trashed);
    await api("DELETE", `/api/admin/pages/${draftPage.id}?force=1`);
    check("force delete removes for good", !(await api("GET", "/api/admin/pages")).json.pages.some((p) => p.id === draftPage.id));

    const post = (await api("POST", "/api/admin/posts", { slug: "wf-post", title: "WF Post" })).json.post;
    await api("DELETE", `/api/admin/posts/${post.id}`);
    check("post delete soft-trashes too", (await api("GET", "/api/admin/posts")).json.posts.find((p) => p.id === post.id)?.trashed === true);
    await api("PUT", `/api/admin/posts/${post.id}`, { trashed: false });
    check("post restore works", !(await api("GET", "/api/admin/posts")).json.posts.find((p) => p.id === post.id)?.trashed);

    // ── Public site search ─────────────────────────────────
    console.log("▸ site search");
    check("query under 2 chars rejected", (await api("GET", "/api/search?q=x", null, { auth: false })).status === 400);
    const found = (await api("GET", "/api/search?q=Live+Header&lang=en", null, { auth: false })).json;
    check("search finds the published page", found?.results?.some((r) => r.path === "int-test"));
    check("search never returns drafts/trashed", !found?.results?.some((r) => r.path.includes("preview-test") || r.path.includes("copy")));
    check("search page renders results", (await (await fetchT(`${B}/en/search?q=Live+Header`)).text()).includes("int-test"));

    // ── Form validation rules + per-form notification ─────
    console.log("▸ form validation rules");
    await api("POST", "/api/admin/forms", {
      name: "Rules", notifyEmail: "owner@example.com",
      fields: [
        { label: "Code", type: "text", pattern: "^[A-Z]{2}\\d{4}$", required: true },
        { label: "Qty", type: "number", min: 1, max: 10 },
        { label: "Email", type: "email" },
      ],
    });
    const rulesForm = (await api("GET", "/api/admin/forms")).json.forms.find((f) => f.slug === "rules");
    check("rules + notifyEmail persist on the form", rulesForm?.notifyEmail === "owner@example.com" && rulesForm?.fields[0]?.pattern === "^[A-Z]{2}\\d{4}$");
    const okSub = await api("POST", "/api/forms/rules", { code: "AB1234", qty: 5, email: "a@b.co" }, { auth: false, headers: { "x-real-ip": "10.4.0.1" } });
    check("valid submission passes all rules", okSub.status === 201);
    check("pattern violation rejected", (await api("POST", "/api/forms/rules", { code: "bad" }, { auth: false, headers: { "x-real-ip": "10.4.0.2" } })).status === 422);
    check("number over max rejected", (await api("POST", "/api/forms/rules", { code: "AB1234", qty: 99 }, { auth: false, headers: { "x-real-ip": "10.4.0.3" } })).status === 422);
    check("malformed email rejected", (await api("POST", "/api/forms/rules", { code: "AB1234", email: "nope" }, { auth: false, headers: { "x-real-ip": "10.4.0.4" } })).status === 422);

    // ── Collection relations + expand ──────────────────────
    console.log("▸ relations");
    const bookSlug = (await api("GET", "/api/content/books", null, { auth: false })).json.entries[0].slug;
    await api("POST", "/api/admin/content-types", {
      name: "Reviews",
      fields: [{ label: "Quote", type: "text", required: true }, { label: "Book", type: "relation", relatesTo: "books" }],
    });
    await api("POST", "/api/admin/content-types/reviews/entries", { status: "published", data: { quote: "A classic.", book: bookSlug } });
    const flatRel = (await api("GET", "/api/content/reviews", null, { auth: false })).json;
    check("relation stays a slug without expand", flatRel.entries[0].book === bookSlug);
    const expanded = (await api("GET", "/api/content/reviews?expand=1", null, { auth: false })).json;
    check("?expand=1 embeds the related entry", expanded.entries[0].book?.title === "Dune" && expanded.entries[0].book?.slug === bookSlug);

    // ── Nested menus ───────────────────────────────────────
    console.log("▸ nested menus");
    await api("POST", "/api/admin/nav", {
      nav: [{
        id: "n1", label: { en: "Work", fr: "Travaux" }, href: "int-test",
        children: [{ id: "n2", label: { en: "Sub Nine", fr: "" }, href: "sched-test", children: [{ id: "n3", label: { en: "TooDeep", fr: "" }, href: "x" }] }],
      }],
    });
    const savedNav = (await api("GET", "/api/admin/nav")).json.nav;
    check("sub-links persist", savedNav[0]?.children?.[0]?.label?.en === "Sub Nine");
    check("depth caps at one sub-level", savedNav[0]?.children?.[0]?.children === undefined);
    check("sub-link renders in the site menu", (await (await fetchT(`${B}/en`)).text()).includes("Sub Nine"));

    // ── Redirect manager ───────────────────────────────────
    console.log("▸ redirects");
    check("redirect rule created", (await api("POST", "/api/admin/redirects", { from: "/old-page.html", to: "/en/int-test" })).status === 201);
    await api("POST", "/api/admin/redirects", { from: "/legacy/*", to: "/en/blog/*", code: 302 });
    check("self-redirect rejected", (await api("POST", "/api/admin/redirects", { from: "/loop", to: "/loop" })).status === 422);
    const r1 = await fetchT(`${B}/old-page.html`, { redirect: "manual" });
    check("old URL 30x-redirects to the new page", [301, 302, 307, 308].includes(r1.status) && (r1.headers.get("location") ?? "").includes("/en/int-test"));
    const r2 = await fetchT(`${B}/legacy/deep/post`, { redirect: "manual" });
    check("wildcard rule carries the FULL tail over", [301, 302, 307, 308].includes(r2.status) && (r2.headers.get("location") ?? "").includes("/en/blog/deep/post"), `got ${r2.status} → ${r2.headers.get("location")}`);
    check("unknown paths still 404", (await fetchT(`${B}/definitely-not-here`)).status === 404);
    const bare = await fetchT(`${B}/int-test`, { redirect: "manual" });
    check("an address without a language goes to the live page", [301, 308].includes(bare.status) && (bare.headers.get("location") ?? "").endsWith("/en/int-test"), `got ${bare.status} → ${bare.headers.get("location")}`);

    // ── Post categories/tags + comments ────────────────────
    console.log("▸ taxonomy & comments");
    const taxPost = (await api("POST", "/api/admin/posts", { slug: "tax-post", title: "Tax Post" })).json.post;
    await api("PUT", `/api/admin/posts/${taxPost.id}`, { status: "published", categories: ["Guides", "News!"], tags: ["Next JS"] });
    const taxSaved = (await api("GET", "/api/admin/posts")).json.posts.find((p) => p.id === taxPost.id);
    check("categories/tags normalized to slugs", taxSaved.categories.join(",") === "guides,news" && taxSaved.tags[0] === "next-js");
    check("blog index filters by category", (await (await fetchT(`${B}/en/blog?cat=guides`)).text()).includes("tax-post") && !(await (await fetchT(`${B}/en/blog?cat=nope`)).text()).includes("tax-post"));

    const cRes = await api("POST", "/api/comments/tax-post", { author: "Visitor", body: "Great write-up!" }, { auth: false });
    check("comment lands in moderation (pending)", cRes.status === 201 && cRes.json.pending === true);
    check("pending comment invisible publicly", ((await api("GET", "/api/comments/tax-post", null, { auth: false })).json.comments ?? []).length === 0);
    const cid = (await api("GET", "/api/admin/comments")).json.comments.find((c) => c.author === "Visitor")?.id;
    await api("PATCH", `/api/admin/comments/${cid}`, { status: "approved" });
    check("approved comment shows on the API", (await api("GET", "/api/comments/tax-post", null, { auth: false })).json.comments.some((c) => c.author === "Visitor"));
    check("approved comment renders on the post", (await (await fetchT(`${B}/en/blog/tax-post`)).text()).includes("Great write-up!"));
    check("comments on unknown posts rejected", (await api("POST", "/api/comments/none", { author: "X", body: "Y" }, { auth: false, headers: { "x-real-ip": "10.5.0.9" } })).status === 404);

    // ── Forms v2: conditional + multipart file upload ─────
    console.log("▸ forms v2");
    await api("POST", "/api/admin/forms", {
      name: "Apply",
      fields: [
        { label: "Kind", type: "select", options: ["personal", "business"] },
        { label: "Company", type: "text", required: true, showIf: { field: "kind", equals: "business" }, step: 1 },
        { label: "Resume", type: "file", step: 2 },
      ],
    });
    check("hidden conditional field skips required", (await api("POST", "/api/forms/apply", { kind: "personal" }, { auth: false, headers: { "x-real-ip": "10.6.0.1" } })).status === 201);
    check("visible conditional field enforced", (await api("POST", "/api/forms/apply", { kind: "business" }, { auth: false, headers: { "x-real-ip": "10.6.0.2" } })).status === 422);
    const fd = new FormData();
    fd.append("kind", "personal");
    fd.append("resume", new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])], "cv.pdf", { type: "application/pdf" }));
    const up = await fetchT(`${B}/api/forms/apply`, { method: "POST", body: fd, headers: { "x-real-ip": "10.6.0.3" } });
    check("multipart file upload accepted", up.status === 201);
    const applySubs = (await api("GET", "/api/admin/forms/apply/submissions")).json.submissions;
    const fileUrl = applySubs.find((s) => s.data.resume)?.data.resume;
    check("upload stored under /api/media", typeof fileUrl === "string" && fileUrl.startsWith("/api/media/form-uploads/"));
    if (typeof fileUrl === "string") {
      check("private upload not public", (await fetchT(B + fileUrl)).status === 404);
      const ownerDownload = await fetchT(B + fileUrl, { headers: { Cookie: cookie } });
      check("owner can download", ownerDownload.status === 200, String(ownerDownload.status));
      check("private upload is an attachment", ownerDownload.headers.get("content-disposition") === "attachment");
    }
    check("media path traversal blocked", (await fetchT(`${B}/api/media/..%2F..%2Fadmin-config.json`)).status === 404 && (await fetchT(`${B}/api/media/form-uploads/../../admin-config.json`)).status === 404);
    const badFd = new FormData();
    badFd.append("kind", "personal");
    badFd.append("resume", new File([new Uint8Array(8)], "evil.exe", { type: "application/x-msdownload" }));
    check("disallowed file type rejected", (await fetchT(`${B}/api/forms/apply`, { method: "POST", body: badFd, headers: { "x-real-ip": "10.6.0.4" } })).status === 415);

    // ── Newsletter ─────────────────────────────────────────
    console.log("▸ newsletter");
    check("unconfigured newsletter fails closed", (await api("POST", "/api/newsletter", { email: "reader@example.com" }, { auth: false })).status === 503);
    const nl = (await api("GET", "/api/admin/newsletter")).json;
    check("unconfirmed signup is not a recipient", nl.subscribers.length === 0);
    const camp = await api("POST", "/api/admin/newsletter/send", { subject: "Hello", body: "First issue" });
    check("no confirmed recipients blocks campaigns", camp.status === 422);
    const badUnsub = await fetchT(`${B}/api/newsletter/unsubscribe?email=reader@example.com&token=forged`);
    check("forged unsubscribe link rejected", badUnsub.status === 400);

    // ── Payments (config surface; live Stripe not reachable in CI) ──
    console.log("▸ payments");
    check("checkout cleanly 503s when unconfigured", (await api("POST", "/api/pay/checkout", { pageId: "x", blockId: "y" }, { auth: false })).status === 503);
    await api("POST", "/api/admin/payments", { stripeSecretKey: "sk_test_fake", stripeWebhookSecret: "whsec_fake" });
    const payCfg = (await api("GET", "/api/admin/payments")).json.config;
    check("keys stored but masked on read", payCfg.stripeSecretKey === "set" && payCfg.stripeWebhookSecret === "set");
    check("webhook rejects unsigned calls", (await api("POST", "/api/pay/webhook", { type: "checkout.session.completed" }, { auth: false })).status === 400);
    await api("POST", "/api/admin/payments", { stripeSecretKey: "", stripeWebhookSecret: "" }); // clear again

    // ── Reusable snippets + booking ────────────────────────
    console.log("▸ snippets & booking");
    await api("POST", "/api/admin/snippets", { name: "Promo Banner", html: "<b>SNIPPET-LIVE</b>" });
    const snipPage = (await api("POST", "/api/admin/pages", { slug: "snip-test", title: "Snip" })).json.page;
    await api("PUT", `/api/admin/pages/${snipPage.id}`, { status: "published", blocks: [{ id: "s1", type: "html", data: { code: "<div>[snippet promo-banner] and [snippet missing-one]</div>" } }] });
    const snipHtml = await (await fetchT(`${B}/en/snip-test`)).text();
    check("snippet token expands on the page", snipHtml.includes("SNIPPET-LIVE"));
    check("unknown snippet degrades silently", !snipHtml.includes("[snippet missing-one]"));

    await api("POST", "/api/admin/booking", { enabled: true, slotMinutes: 60 });
    const bookDate = (() => { const d = new Date(Date.now() + 7 * 86_400_000); d.setDate(d.getDate() + ((8 - d.getDay()) % 7)); return d.toISOString().slice(0, 10); })(); // a future Monday
    const slots1 = (await api("GET", `/api/booking?date=${bookDate}`, null, { auth: false })).json.slots;
    check("slots offered from weekly availability", Array.isArray(slots1) && slots1.includes("09:00"));
    check("booking a slot works", (await api("POST", "/api/booking", { date: bookDate, time: "09:00", name: "Visitor", email: "v@x.co" }, { auth: false })).status === 201);
    check("booked slot disappears from availability", !(await api("GET", `/api/booking?date=${bookDate}`, null, { auth: false })).json.slots.includes("09:00"));
    check("double-booking rejected", (await api("POST", "/api/booking", { date: bookDate, time: "09:00", name: "V2", email: "v2@x.co" }, { auth: false, headers: { "x-real-ip": "10.8.0.2" } })).status === 422);
    const bookingId = (await api("GET", "/api/admin/booking")).json.bookings.find((b) => b.slot === `${bookDate}T09:00` && b.status === "confirmed")?.id;
    await api("DELETE", `/api/admin/booking?id=${bookingId}`);
    check("admin cancel frees the slot", (await api("GET", `/api/booking?date=${bookDate}`, null, { auth: false })).json.slots.includes("09:00"));

    // ── Forum + courses ────────────────────────────────────
    console.log("▸ forum & courses");
    check("forum 404s while disabled", (await fetchT(`${B}/en/forum`)).status === 404);
    check("forum posting rejected while disabled", (await api("POST", "/api/forum", { title: "Hi there", body: "x", author: "V" }, { auth: false, headers: { "x-real-ip": "10.9.0.1" } })).status === 403);
    const sF = (await api("GET", "/api/admin/settings")).json.settings;
    await api("POST", "/api/admin/settings", { settings: { ...sF, forumEnabled: true } });
    check("thread lands in moderation", (await api("POST", "/api/forum", { title: "How to deploy?", body: "Workers or Docker?", author: "Visitor" }, { auth: false, headers: { "x-real-ip": "10.9.0.2" } })).status === 201);
    check("pending thread invisible on /forum", !(await (await fetchT(`${B}/en/forum`)).text()).includes("How to deploy?"));
    const th = (await api("GET", "/api/admin/forum")).json.threads.find((t) => t.title === "How to deploy?");
    await api("PATCH", "/api/admin/forum", { kind: "thread", id: th.id, status: "approved" });
    check("approved thread renders", (await (await fetchT(`${B}/en/forum`)).text()).includes("How to deploy?"));
    check("reply lands in moderation", (await api("POST", `/api/forum/${th.id}/replies`, { body: "Use the wizard", author: "Helper" }, { auth: false, headers: { "x-real-ip": "10.9.0.3" } })).status === 201);
    const rp = (await api("GET", "/api/admin/forum")).json.replies.find((r) => r.threadId === th.id);
    await api("PATCH", "/api/admin/forum", { kind: "reply", id: rp.id, status: "approved" });
    check("approved reply renders on the thread", (await (await fetchT(`${B}/en/forum/${th.id}`)).text()).includes("Use the wizard"));

    const courseRes = (await api("POST", "/api/admin/courses", { title: { en: "Edge 101" } })).json.course;
    await api("PUT", `/api/admin/courses/${courseRes.id}`, { status: "published", description: { en: "Learn the edge" }, lessons: [{ title: { en: "First Lesson" }, body: { en: "<p>LESSON-BODY</p>" } }] });
    check("published course lists at /learn", (await (await fetchT(`${B}/en/learn`)).text()).includes("Edge 101"));
    check("lesson page renders its body", (await (await fetchT(`${B}/en/learn/edge-101/first-lesson`)).text()).includes("LESSON-BODY"));
    await api("PUT", `/api/admin/courses/${courseRes.id}`, { status: "draft" });
    check("draft course hidden from the public", (await fetchT(`${B}/en/learn/edge-101`)).status === 404);

    // ── OAuth flag ─────────────────────────────────────────
    check("SSO reports disabled without env config", (await api("GET", "/api/auth/oauth/google", null, { auth: false })).json.enabled === false);
    check("SSO start 404s when unconfigured", (await fetchT(`${B}/api/auth/oauth/google/start`)).status === 404);

    // ── Rate limiting (in-memory path in fs mode) ──────────
    console.log("▸ rate limiting");
    cookie = "";
    let limited = false;
    for (let i = 0; i < 12; i++) {
      const r = await api("POST", "/api/admin/login", { password: "wrong-wrong" }, { keepCookie: false });
      if (r.status === 429) limited = true;
    }
    check("login attempts are rate limited", limited);

    // ── Sitemap ────────────────────────────────────────────
    const sm = await (await fetchT(`${B}/sitemap.xml`)).text();
    check("sitemap lists published page once", (sm.match(/\/en\/int-test/g) ?? []).length === 1);
    check("sitemap has no duplicate legal entries", (sm.match(/\/en\/privacy/g) ?? []).length === 1);

    // ── 4.0: browser-test fault routes stay off without EDGEPRESS_E2E_FAULTS ──
    check("test fault routes are not found in a normal install", (await fetchT(`${B}/api/e2e/fail`)).status === 404 && (await fetchT(`${B}/en/e2e-fail`)).status === 404);
  } finally {
    server.kill();
    // Windows: make sure the whole tree dies.
    if (process.platform === "win32" && server.pid) {
      try {
        const { execSync } = await import("node:child_process");
        execSync(`taskkill /pid ${server.pid} /T /F`, { stdio: "ignore" });
      } catch {
        /* already dead */
      }
    }
    rmSync(DATA_DIR, { recursive: true, force: true });
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.log("Failed:", fails.join(" | "));
    if (process.env.CI) console.log("\n--- server log tail ---\n" + serverLog.slice(-3000));
    process.exit(1);
  }
  // Windows: the dev server's surviving pipe handles can keep this process
  // alive after a successful run — exit explicitly so pipelines see EOF.
  process.exit(0);
}

main().catch((e) => {
  console.error("Integration runner crashed:", e);
  process.exit(1);
});
