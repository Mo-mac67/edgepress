/**
 * Browser tests of 3.8 (Playwright, Chromium): the site clone from end to end and the new site features.
 *   - the clone command captures a local fixture site (robots.txt respected) into a package;
 *   - AI Studio reads the package, shows the plan, creates drafts, a design draft, forms and redirects, and logs it;
 *   - nothing is live until published; after publishing, the header, footer, blocks and form work on the site;
 *   - Persian: right-to-left pages with Vazirmatn, booking day picker in the Persian calendar;
 *   - exact sections keep their scoped CSS and drawings, without scripts.
 *
 *   node tests/e2e/studio.mjs                    boots its own server (production build when CI is set)
 *   node tests/e2e/studio.mjs --prod --no-build  uses the existing production build
 *   EP_E2E_URL=http://localhost:3700 node …      uses a running server with a fresh data folder
 */
import { spawn, execFile, execFileSync, execSync } from "node:child_process";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const PASSWORD = "e2e-password-123";
const SETUP_TOKEN = "e2e-setup-token-not-for-production-1234567";
const APP = join(import.meta.dirname, "..", "..");
let B = process.env.EP_E2E_URL;
let passed = 0, failed = 0;
const fails = [];
const check = (name, ok, detail = "") => {
  if (ok) { passed++; console.log(`  ✓ ${name}`); } else { failed++; fails.push(name); console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`); }
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000, step = 250) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch { /* retry */ } await wait(step); }
  return last;
}

// The fixture site, served like any website.
const SITE = join(APP, "tests", "fixtures", "clone-site");
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".txt": "text/plain", ".xml": "application/xml" };
const site = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
  let file = join(SITE, path);
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (!file.startsWith(SITE) || !existsSync(file)) { res.writeHead(404, { "Content-Type": "text/html" }); res.end("<h1>Not found</h1>"); return; }
  res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" });
  res.end(readFileSync(file));
});
await new Promise((r) => site.listen(0, r));
const SITE_URL = `http://localhost:${site.address().port}/`;

let server;
async function boot() {
  if (B) return;
  const port = Number(process.env.EP_E2E_PORT || 3900 + (process.pid % 90));
  B = `http://localhost:${port}`;
  const env = { ...process.env, EDGEPRESS_STORAGE: "fs", DATA_DIR: mkdtempSync(join(tmpdir(), "ep-e2e38-")), ADMIN_SECRET: "e2e-secret-not-for-production-1234567890", SETUP_TOKEN, EDGEPRESS_INSECURE_HTTP: "1", NEXT_TELEMETRY_DISABLED: "1" };
  const prod = !!process.env.CI || process.argv.includes("--prod");
  if (prod && !process.argv.includes("--no-build")) execSync("npm run build", { cwd: APP, env, stdio: "inherit" });
  server = spawn(process.execPath, [join(APP, "node_modules", "next", "dist", "bin", "next"), prod ? "start" : "dev", ...(prod ? [] : ["--webpack"]), "-p", String(port)], { cwd: APP, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  server.stdout.on("data", (d) => (log += d));
  server.stderr.on("data", (d) => (log += d));
  server.log = () => log;
  const ok = await until(async () => (await fetch(`${B}/api/setup`)).ok, 180000, 1000);
  if (!ok) throw new Error("server did not start\n" + log.slice(-3000));
}

const browser = await (async () => { await boot(); return chromium.launch(); })();
const admin = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
await admin.addInitScript(() => { try { localStorage.setItem("ep3-tour-offered", "1"); } catch { /* */ } });
const api = admin.request;
const j = async (r) => { try { return await r.json(); } catch { return null; } };
const live = async (path) => { const r = await fetch(`${B}${path}`); return { status: r.status, html: await r.text() }; };

try {
  // ── The clone command ──────────────────────────────────
  console.log("▸ clone command on the fixture site");
  const zip = join(mkdtempSync(join(tmpdir(), "ep-pkg-")), "site.zip");
  // Asynchronous: the fixture site is served by this same process.
  const out = await new Promise((resolve) => execFile(process.execPath, [join(APP, "scripts", "clone.mjs"), SITE_URL, "--yes", "--delay", "0", "--out", zip], { cwd: APP, encoding: "utf8", timeout: 240000 }, (_e, stdout, stderr) => resolve(`${stdout}${stderr}`)));
  check("the command writes a package", existsSync(zip) && /Done: 2 page\(s\)/.test(out), out.split("\n").slice(-6).join(" | "));
  check("robots.txt is respected", /Done: .*note/.test(out) && !/secret/.test(execFileSync("unzip", ["-p", zip, "pages/1.json", "pages/2.json"], { encoding: "utf8" })));

  // ── Owner setup ─────────────────────────────────────────
  await api.post(`${B}/api/setup`, { data: { siteName: "E2E 3.8", password: PASSWORD, setupToken: SETUP_TOKEN } });
  check("owner signs in", (await api.post(`${B}/api/admin/login`, { data: { password: PASSWORD } })).status() === 200);
  const s0 = (await j(await api.get(`${B}/api/admin/settings`))).settings;
  await api.post(`${B}/api/admin/settings`, { data: { settings: { ...s0, locales: ["en", "fa"] } } });
  const pagesBefore = (await j(await api.get(`${B}/api/admin/pages`))).pages;
  const home = pagesBefore.find((p) => p.slug === "");
  await api.put(`${B}/api/admin/pages/${home.id}`, { data: { intent: "publish", blocks: [{ id: "hh", type: "header", data: { eyebrow: { en: "", fr: "" }, title: { en: "Old home", fr: "" }, subtitle: { en: "", fr: "" }, align: "center" } }] } });

  // ── AI Studio: clone a site ────────────────────────────
  console.log("▸ AI Studio › Clone a site (package)");
  const page = await admin.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${B}/en/admin?tab=studio`, { waitUntil: "domcontentloaded", timeout: 120000 });
  const upload = page.locator('input[type="file"][accept=".zip,application/zip"]');
  check("the Studio opens from a link (?tab=studio)", await until(async () => (await upload.count()) === 1, 60000));
  check("upload waits for the right-to-copy box", await upload.isDisabled());
  await page.getByLabel("I have the right to copy this site").check();
  await upload.setInputFiles(zip);
  const table = page.locator("table tbody tr");
  check("the plan lists both pages", await until(async () => (await table.count()) === 2, 60000));
  const rowText = await table.first().innerText();
  check("…with sections, new address and text kept", /hero/.test(rowText) && /\/en \(home\)/.test(rowText) && /\d+%/.test(rowText), rowText.replace(/\s+/g, " "));
  check("the design is read from the source", (await page.locator("text=Brand: Maple Bakery").count()) === 1);
  const SHOTS = process.env.EP_SHOTS;
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "studio-review.png"), fullPage: true });
  await page.getByRole("button", { name: /Create drafts/ }).click();
  check("the drafts are created", await until(async () => (await page.locator("text=The clone is ready to review").count()) === 1, 120000));
  check("no script errors in the Studio", errors.length === 0, errors.join(" | "));

  const pages = (await j(await api.get(`${B}/api/admin/pages`))).pages;
  // The starter site has an About page: the clone goes into it as its working copy.
  const about = pages.find((p) => p.slug === "about" && !p.trashed);
  const homeAfter = pages.find((p) => p.id === home.id);
  check("a page at the same address gets the clone as its working copy", about?.status === "published" && JSON.stringify(about.staged?.blocks ?? []).includes("Since 1984") && !JSON.stringify(about.blocks).includes("Since 1984"), JSON.stringify({ slug: about?.slug, staged: about?.staged?.blocks?.map((b) => b.type) }));
  check("the live home page is untouched; its working copy holds the clone", homeAfter.blocks[0].data.title.en === "Old home" && homeAfter.staged?.blocks?.[0]?.type === "hero");
  check("pictures point at Media", JSON.stringify(homeAfter.staged.blocks).includes("/api/media/") && !JSON.stringify(homeAfter.staged.blocks).includes("localhost:" + site.address().port + "/img"));
  const theme = await j(await api.get(`${B}/api/admin/theme`));
  check("the design waits as a draft", theme.draft?.theme?.colors?.accent === "#d9822b" && theme.theme.colors.accent !== "#d9822b");
  check("…with header, footer and menu", theme.draft?.brand?.chrome?.headerLayout === "inline" && theme.draft.brand.chrome.footerColumns?.length === 2 && theme.draft.nav?.length === 4 && /^\/api\/media\//.test(theme.draft.brand.chrome.logo ?? ""));
  check("…and the site's own font", /^\/api\/media\/.*\.woff2$/.test(theme.draft?.theme?.customFonts?.body?.url ?? ""));
  const forms = (await j(await api.get(`${B}/api/admin/forms`))).forms;
  check("the order form becomes an EdgePress form", forms.some((f) => f.fields.some((x) => x.key === "email") && f.submitLabel === "Send request"));
  const redirects = await j(await api.get(`${B}/api/admin/redirects`));
  check("old addresses redirect to the new pages", JSON.stringify(redirects).includes("/about.html"));
  const jobs = (await j(await api.get(`${B}/api/admin/studio/jobs`))).jobs;
  check("the job is recorded as done", jobs[0]?.status === "done" && jobs[0].results?.pages?.length === 2);
  const detail = await j(await api.get(`${B}/api/admin/studio/jobs?id=${jobs[0].id}`));
  check("…with its log", detail.logs.length >= 4 && detail.logs.some((l) => l.message.includes("Working copy of the live page /about")));
  check("nothing is live yet", !(await live("/en/about")).html.includes("Since 1984") && !(await live("/en")).html.includes("Fresh bread"));

  console.log("▸ Studio › Jobs and logs");
  await page.getByRole("tab", { name: "Jobs and logs" }).click();
  await page.locator("ul.card button").first().click();
  check("the job shows pages and log", await until(async () => (await page.locator("text=Working copy of the live page /about").count()) >= 1 && (await page.locator("a[href*='/admin/pages/']").count()) >= 2, 20000));
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Log (CSV)" }).click()]);
  check("the log downloads as CSV", /\.csv$/.test(download.suggestedFilename()));
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "studio-job.png"), fullPage: true });
  await page.getByRole("tab", { name: "Assistant" }).click();
  check("the assistant explains it needs AI first", await until(async () => (await page.locator("text=Set up AI first").count()) === 1));
  await Promise.all([page.waitForResponse((r) => r.url().includes("/api/admin/studio/settings")), page.getByRole("tab", { name: "Settings and usage" }).click()]);
  // The settings form fills itself in when they load: type again until the value stays.
  await until(async () => { await page.getByLabel("Account ID").fill("not-an-id"); await wait(300); return (await page.getByLabel("Account ID").inputValue()) === "not-an-id"; }, 10000);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  check("cloud settings check the account ID", await until(async () => (await page.locator("text=32 letters and digits").count()) >= 1));

  // ── Publish and visit ──────────────────────────────────
  console.log("▸ published clone on the site");
  await api.post(`${B}/api/admin/theme`, { data: { action: "publish" } });
  await api.put(`${B}/api/admin/pages/${about.id}`, { data: { intent: "publish" } });
  await api.put(`${B}/api/admin/pages/${home.id}`, { data: { intent: "publish" } });
  const visitor = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const v = await visitor.newPage();
  const vErrors = [];
  v.on("pageerror", (e) => vErrors.push(e.message));
  await v.goto(`${B}/en`, { waitUntil: "networkidle" });
  const scrollAll = async (pg) => pg.evaluate(async () => { for (let y = 0; y < document.documentElement.scrollHeight; y += 400) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); } window.scrollTo(0, 0); await new Promise((r) => setTimeout(r, 600)); });
  if (SHOTS) { await scrollAll(v); await v.screenshot({ path: join(SHOTS, "clone-home.png"), fullPage: true }); await v.goto(SITE_URL, { waitUntil: "networkidle" }); await v.screenshot({ path: join(SHOTS, "source-home.png"), fullPage: true }); await v.goto(`${B}/en`, { waitUntil: "networkidle" }); }
  check("the home page shows the cloned hero", (await v.locator("h1").first().innerText()).includes("Fresh bread, every morning"));
  check("the header has the logo, the menu on the bar and the top bar", (await v.locator("header img[alt]").count()) >= 1 && (await v.locator("header nav a").count()) >= 4 && (await v.locator("header").innerText()).includes("Open every day"));
  check("the starter site's footer line is gone", !(await v.locator("footer").innerText()).includes("This site runs on EdgePress"));
  check("the footer has the cloned columns", (await v.locator("footer").innerText()).includes("Visit") && (await v.locator("footer").innerText()).includes("Company"));
  check("FAQ and stats are native blocks", (await v.locator("details summary").count()) >= 2 && (await v.locator("text=loaves a month").count()) === 1);
  await v.getByLabel("Your name *").fill("Sara");
  await v.getByLabel("Email *").fill("sara@example.com");
  await v.getByRole("button", { name: "Send request" }).click();
  check("the cloned form sends to EdgePress Forms", await until(async () => (await v.locator("[role=status]").count()) === 1, 15000));
  const font = await v.evaluate(() => getComputedStyle(document.body).fontFamily);
  check("the site's own font is used", /Bakery Sans/.test(font), font);
  const r = await fetch(`${B}/about.html`, { redirect: "manual" });
  check("the About page shows the cloned story after publishing", (await live("/en/about")).html.includes("Since 1984"));
  check("the old address redirects (301)", [301, 308].includes(r.status) && (r.headers.get("location") ?? "").endsWith(`/en/${about.slug}`), `${r.status} ${r.headers.get("location")}`);
  check("no script errors on the site", vErrors.length === 0, vErrors.join(" | "));

  // ── Exact section and new blocks ───────────────────────
  console.log("▸ exact section, new blocks, Persian");
  const created = await j(await api.post(`${B}/api/admin/pages`, { data: { slug: "blocks-38", title: "Blocks" } }));
  await api.put(`${B}/api/admin/pages/${created.page.id}`, { data: { intent: "publish", blocks: [
    { id: "sec1", type: "section", data: { html: '<div class="box" id="hi"><svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="red"/></svg><h2>Exact</h2><script>window.hacked=1</script><img src="x" onerror="window.hacked=2"></div>', css: "body{background:rgb(1,2,3)} .box{padding:31px} #hi h2{color:rgb(200,0,0)} @import url(https://evil.example/a.css);" } },
    { id: "pr1", type: "pricing", data: { title: { en: "Plans", fr: "", fa: "پلن‌ها" }, subtitle: { en: "", fr: "" }, plans: [{ name: { en: "Basic", fr: "", fa: "پایه" }, price: { en: "$9", fr: "", fa: "۹ دلار" }, period: { en: "month", fr: "", fa: "ماه" }, description: { en: "", fr: "" }, features: { en: "One\nTwo", fr: "", fa: "یک\nدو" }, buttonLabel: { en: "Choose", fr: "", fa: "انتخاب" }, buttonHref: "/contact", highlight: true }] } },
    { id: "tb1", type: "tabs", data: { title: { en: "", fr: "" }, items: [{ label: { en: "First", fr: "", fa: "اول" }, content: { en: "<p>One</p>", fr: "", fa: "<p>یک</p>" } }, { label: { en: "Second", fr: "", fa: "دوم" }, content: { en: "<p>Two</p>", fr: "", fa: "<p>دو</p>" } }] } },
    { id: "bk1", type: "booking", data: { title: { en: "Book", fr: "", fa: "رزرو" }, subtitle: { en: "", fr: "" } } },
  ] } });
  await api.post(`${B}/api/admin/booking`, { data: { enabled: true, timeZone: "Asia/Tehran", days: Object.fromEntries(["0", "1", "2", "3", "4", "5", "6"].map((d) => [d, { start: "09:00", end: "17:00" }])) } });
  await v.goto(`${B}/en/blocks-38`, { waitUntil: "networkidle" });
  const sec = v.locator('[data-ep-sec="sec1"]');
  check("the exact section keeps its scoped styles", (await sec.locator(".box").evaluate((e) => getComputedStyle(e).paddingTop)) === "31px" && (await sec.locator("h2").evaluate((e) => getComputedStyle(e).color)) === "rgb(200, 0, 0)");
  check("…its drawing, but no scripts", (await sec.locator("svg circle").count()) === 1 && (await v.evaluate(() => window.hacked)) === undefined && !(await live("/en/blocks-38")).html.includes("evil.example"));
  check("…and its CSS does not leak to the page", (await v.evaluate(() => getComputedStyle(document.body).backgroundColor)) !== "rgb(1, 2, 3)");
  await v.getByRole("tab", { name: "Second" }).click();
  check("tabs switch", await v.getByRole("tabpanel").filter({ hasText: "Two" }).isVisible());
  check("the pricing plan shows its features", (await v.locator("text=Most popular").count()) === 1 && (await v.locator("li", { hasText: "Two" }).count()) >= 1);
  await v.goto(`${B}/fa/blocks-38`, { waitUntil: "networkidle" });
  check("Persian pages are right to left", (await v.evaluate(() => document.documentElement.dir)) === "rtl");
  const faFont = await v.evaluate(() => getComputedStyle(document.body).fontFamily);
  check("Persian text uses Vazirmatn", /Vazirmatn/.test(faFont), faFont);
  check("the booking picker speaks Persian with the Persian calendar", await until(async () => (await v.locator("[data-booking-widget] [role=option]").first().innerText()).includes("امروز") && /[۰-۹]/.test(await v.locator("[data-booking-widget]").innerText()), 20000));
  check("Persian tabs read in order", (await v.getByRole("tab").first().innerText()) === "اول");
  await visitor.close();

  // ── Phone width ────────────────────────────────────────
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  const m = await phone.newPage();
  await m.goto(`${B}/en`, { waitUntil: "networkidle" });
  check("phone: the menu moves into the Menu button", (await m.locator("header nav").isVisible()) === false && (await m.getByRole("button", { name: "Open menu" }).isVisible()));
  if (SHOTS) { await m.evaluate(async () => { for (let y = 0; y < document.documentElement.scrollHeight; y += 400) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); } window.scrollTo(0, 0); await new Promise((r) => setTimeout(r, 600)); }); await m.screenshot({ path: join(SHOTS, "clone-phone.png"), fullPage: true }); }
  check("phone: no sideways scrolling", (await m.evaluate(() => document.documentElement.scrollWidth)) <= 392);
  await phone.close();

  // ── 3.9: a ready-made template ─────────────────────────
  console.log("▸ AI Studio › Use a ready-made template");
  const { writeZip } = await import("../../scripts/clone.mjs");
  const TPL = join(APP, "tests", "fixtures", "clone-template");
  const tplZip = join(mkdtempSync(join(tmpdir(), "ep-tpl-")), "bloom-template.zip");
  (await import("node:fs")).writeFileSync(tplZip, writeZip(["index.html", "about.html", "css/style.css", "img/hero.png", "fonts/display.woff2"].map((name) => ({ name, data: readFileSync(join(TPL, name)) }))));
  const tplPagesBefore = (await j(await api.get(`${B}/api/admin/pages`))).pages;
  const tplNavBefore = JSON.stringify(await j(await api.get(`${B}/api/admin/nav`)));
  const tp = await admin.newPage();
  const tplErrors = [];
  tp.on("pageerror", (e) => tplErrors.push(e.message));
  await tp.goto(`${B}/en/admin?tab=studio`, { waitUntil: "domcontentloaded", timeout: 120000 });
  const tplUpload = tp.locator("input[data-template-upload]");
  await until(async () => (await tplUpload.count()) === 1, 60000);
  await tp.getByLabel("I have the right to copy this site").check();
  await tplUpload.setInputFiles(tplZip);
  const tplRows = tp.locator("table tbody tr");
  check("template: both pages are planned", await until(async () => (await tplRows.count()) === 2, 60000));
  check("template: its scripts never ran (script tag, onload, onerror)", (await tp.evaluate(() => window.__templateScriptRan)) === undefined);
  const firstRow = await tplRows.first().innerText();
  check("template: the tall masthead is the page's hero, the home page gets an address of its own", /hero/.test(firstRow) && !/\(home\)/.test(firstRow), firstRow.replace(/\s+/g, " "));
  if (SHOTS) await tp.screenshot({ path: join(SHOTS, "template-review.png"), fullPage: true });
  await tp.getByRole("button", { name: /Create drafts/ }).click();
  const keep = tp.getByRole("button", { name: /Keep the old addresses/ });
  if (await keep.isVisible({ timeout: 3000 }).catch(() => false)) await keep.click();
  check("template: the drafts are created", await until(async () => (await tp.locator("text=The clone is ready to review").count()) === 1, 120000));
  check("template: no script errors in the Studio", tplErrors.length === 0, tplErrors.join(" | "));
  const tTheme = await j(await api.get(`${B}/api/admin/theme`));
  check("template: its colours and own font are the design draft", tTheme.draft?.theme?.colors?.accent === "#c0392b" && /^\/api\/media\/.*\.woff2$/.test(tTheme.draft?.theme?.customFonts?.display?.url ?? ""), JSON.stringify(tTheme.draft?.theme?.colors ?? {}).slice(0, 200));
  const tChrome = tTheme.draft?.brand?.chrome ?? {};
  check("template: only its look (header layout and mode, footer style), not its menu, name, logo or links", Object.keys(tChrome).sort().join(",") === "footerStyle,headerLayout,headerMode" && tChrome.headerLayout === "inline" && tChrome.footerStyle === "dark" && !tTheme.draft?.brand?.brandName && !JSON.stringify(tTheme.draft?.nav ?? []).includes("Services"), JSON.stringify(tTheme.draft?.brand ?? {}).slice(0, 300));
  const tplPagesAfter = (await j(await api.get(`${B}/api/admin/pages`))).pages;
  const tplAdded = tplPagesAfter.filter((p) => !tplPagesBefore.some((x) => x.id === p.id));
  check("template: its pages are new drafts", tplAdded.length === 2 && tplAdded.every((p) => p.status === "draft") && tplAdded.some((p) => p.blocks[0]?.type === "hero" && /nails, done beautifully/i.test(JSON.stringify(p.blocks[0]))), tplAdded.map((p) => `${p.slug}:${p.status}:${p.blocks.map((b) => b.type)}`).join(" "));
  const tplHomeNow = tplPagesAfter.find((p) => p.slug === "" && !p.trashed), tplHomeBefore = tplPagesBefore.find((p) => p.slug === "" && !p.trashed);
  check("template: the owner's pages keep their content", JSON.stringify(tplHomeNow.blocks) === JSON.stringify(tplHomeBefore.blocks) && JSON.stringify(tplHomeNow.staged ?? null) === JSON.stringify(tplHomeBefore.staged ?? null));
  check("template: the live menu is unchanged", JSON.stringify(await j(await api.get(`${B}/api/admin/nav`))) === tplNavBefore);
  await tp.close();
} catch (e) {
  failed++;
  fails.push(String(e?.message ?? e));
  console.log("  ✗ crashed:", e?.stack ?? e);
} finally {
  await browser.close().catch(() => {});
  site.close();
  if (server) { if (failed) console.log("--- server log tail ---\n" + server.log().slice(-3000)); server.kill(); }
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) { console.log("Failed:\n - " + fails.join("\n - ")); process.exit(1); }
}
