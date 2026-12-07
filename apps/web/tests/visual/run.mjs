#!/usr/bin/env node
/**
 * 4.0 visual regression tests: screenshots of the public starter pages (1440, 768 and 390 px) and of the admin
 * (main tabs, the page editor, the Add panel, dialogs; light and dark) compared with stored baselines, pixel by
 * pixel with a small tolerance (anti-aliasing and a few changed pixels pass; a moved or restyled part does not).
 *
 *   node tests/visual/run.mjs --prod [--no-build]   compare with tests/visual/baselines (CI)
 *   node tests/visual/run.mjs --prod --update        write the baselines (after an intended change)
 *   node tests/visual/run.mjs --only=admin-          only shots whose name starts with this
 *
 * Fonts and anti-aliasing differ between machines, so baselines are made where they are checked: CI runs this in
 * the Playwright container (mcr.microsoft.com/playwright). To accept an intended change, run the CI workflow by hand
 * with "visual_update" on: it makes the baselines there and pushes them to a branch visual-baselines/<run id> to
 * merge. Differences are written to tests/visual/output (baseline, actual, diff) and uploaded by CI.
 * Moving parts (dates, the clock, animations, the caret) are frozen or masked.
 */
import { execSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
const { chromium } = createRequire(import.meta.url)("playwright");

const APP = join(import.meta.dirname, "..", "..");
const BASE_DIR = join(import.meta.dirname, "baselines");
const OUT_DIR = join(import.meta.dirname, "output");
const UPDATE = process.argv.includes("--update");
const ONLY = (process.argv.find((a) => a.startsWith("--only=")) ?? "").slice(7);
/** Share of pixels that may differ (after anti-aliasing is ignored) before a shot fails. */
const MAX_RATIO = Number(process.env.EP_VISUAL_MAX_RATIO || 0.004);
const PASSWORD = "visual-password-123";
const SETUP_TOKEN = "visual-setup-token-not-for-production-12345";
const FIXED_NOW = new Date("2026-06-15T10:00:00Z");
let B = "";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000, step = 250) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch { /* retry */ } await wait(step); }
  return null;
}

let server;
async function boot() {
  // A fixed port: the address shows in a few places.
  const port = Number(process.env.EP_VISUAL_PORT || 3791);
  B = `http://localhost:${port}`;
  const env = { ...process.env, EDGEPRESS_STORAGE: "fs", EDGEPRESS_MEDIA: "fs", DATA_DIR: mkdtempSync(join(tmpdir(), "ep-visual-")), ADMIN_SECRET: "visual-secret-not-for-production-1234567890", SETUP_TOKEN, EDGEPRESS_INSECURE_HTTP: "1", NEXT_TELEMETRY_DISABLED: "1" };
  const prod = !!process.env.CI || process.argv.includes("--prod");
  if (prod && !process.argv.includes("--no-build")) execSync("npm run build", { cwd: APP, env, stdio: "inherit" });
  server = spawn(process.execPath, [join(APP, "node_modules", "next", "dist", "bin", "next"), prod ? "start" : "dev", ...(prod ? [] : ["--webpack"]), "-p", String(port)], { cwd: APP, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  server.stdout.on("data", (d) => (log += d));
  server.stderr.on("data", (d) => (log += d));
  server.log = () => log;
  if (!(await until(async () => (await fetch(`${B}/api/setup`)).ok, 180000, 1000))) throw new Error("server did not start\n" + log.slice(-3000));
}

/**
 * Text is drawn with fonts shipped with this test (tests/visual/fonts), never the machine's: a baseline made in CI
 * then matches a run anywhere else. They are served at a made-up address and set on every element of every frame.
 */
const FONT_DIR = join(import.meta.dirname, "fonts");
const FONT_CSS = [
  '@font-face{font-family:"EP Visual";src:url(/__visual-fonts/Inter-Regular.woff2) format("woff2");font-weight:1 499}',
  '@font-face{font-family:"EP Visual";src:url(/__visual-fonts/Inter-SemiBold.woff2) format("woff2");font-weight:500 649}',
  '@font-face{font-family:"EP Visual";src:url(/__visual-fonts/Inter-Bold.woff2) format("woff2");font-weight:650 1000}',
  '@font-face{font-family:"EP Visual Mono";src:url(/__visual-fonts/DejaVuSansMono.woff2) format("woff2")}',
  '*,*::before,*::after{font-family:"EP Visual"!important}',
  'code,pre,kbd,samp,code *,pre *,.font-mono,[class*="mono"]{font-family:"EP Visual Mono"!important}',
].join("");
async function visualContext(browser, options) {
  const ctx = await browser.newContext({ deviceScaleFactor: 1, reducedMotion: "reduce", ...options });
  await ctx.route(/\/__visual-fonts\/[\w.-]+\.woff2$/, (route) => {
    const name = new URL(route.request().url()).pathname.split("/").pop();
    return route.fulfill({ body: readFileSync(join(FONT_DIR, name)), contentType: "font/woff2", headers: { "access-control-allow-origin": "*" } });
  });
  await ctx.addInitScript((css) => {
    const add = () => { if (document.getElementById("ep-visual-fonts")) return; const s = document.createElement("style"); s.id = "ep-visual-fonts"; s.textContent = css; (document.head || document.documentElement).appendChild(s); };
    if (document.documentElement) add(); else document.addEventListener("DOMContentLoaded", add);
    document.addEventListener("DOMContentLoaded", add);
  }, FONT_CSS);
  return ctx;
}

/** Freezes what moves: animations, transitions, the caret, smooth scrolling; the browser's clock is fixed. */
const STILL = "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}";
async function settle(page) {
  await page.addStyleTag({ content: STILL }).catch(() => {});
  for (const f of page.frames()) await f.addStyleTag({ content: STILL }).catch(() => {});
  for (const f of page.frames()) await f.evaluate(() => document.fonts?.ready).catch(() => {});
  await page.waitForLoadState("networkidle").catch(() => {});
  await wait(400);
}

const results = [];
async function shot(name, page, { full = false, mask = [] } = {}) {
  if (ONLY && !name.startsWith(ONLY)) return;
  await settle(page);
  const buf = await page.screenshot({ fullPage: full, animations: "disabled", caret: "hide", mask: mask.map((m) => page.locator(m)), maskColor: "#ff00ff" });
  const file = join(BASE_DIR, `${name}.png`);
  if (UPDATE) { writeFileSync(file, buf); results.push({ name, status: "updated" }); console.log(`  ↻ ${name}`); return; }
  if (!existsSync(file)) { results.push({ name, status: "missing" }); writeFileSync(join(OUT_DIR, `${name}.actual.png`), buf); console.log(`  ✗ ${name} — no baseline (run with --update in CI)`); return; }
  const a = PNG.sync.read(readFileSync(file)), b = PNG.sync.read(buf);
  if (a.width !== b.width || a.height !== b.height) {
    results.push({ name, status: "size" });
    writeFileSync(join(OUT_DIR, `${name}.actual.png`), buf);
    console.log(`  ✗ ${name} — size ${b.width}×${b.height}, baseline ${a.width}×${a.height}`);
    return;
  }
  const diff = new PNG({ width: a.width, height: a.height });
  const n = pixelmatch(a.data, b.data, diff.data, a.width, a.height, { threshold: 0.12, includeAA: false });
  const ratio = n / (a.width * a.height);
  if (ratio > MAX_RATIO) {
    results.push({ name, status: "diff", ratio });
    writeFileSync(join(OUT_DIR, `${name}.actual.png`), buf);
    writeFileSync(join(OUT_DIR, `${name}.baseline.png`), readFileSync(file));
    writeFileSync(join(OUT_DIR, `${name}.diff.png`), PNG.sync.write(diff));
    console.log(`  ✗ ${name} — ${(ratio * 100).toFixed(2)}% of pixels differ`);
  } else { results.push({ name, status: "ok", ratio }); console.log(`  ✓ ${name}${n ? ` (${(ratio * 100).toFixed(3)}%)` : ""}`); }
}

mkdirSync(BASE_DIR, { recursive: true });
rmSync(OUT_DIR, { recursive: true, force: true });
mkdirSync(OUT_DIR, { recursive: true });
await boot();
const browser = await chromium.launch();
let crashed = null;
try {
  // A fixed site: setup, then the starter content as it ships.
  const setupCtx = await browser.newContext();
  await setupCtx.request.post(`${B}/api/setup`, { data: { siteName: "Visual Studio", password: PASSWORD, setupToken: SETUP_TOKEN } });
  await setupCtx.close();

  console.log("▸ public site");
  const sizes = [["desktop", 1440, 900], ["tablet", 768, 1024], ["mobile", 390, 844]];
  for (const [label, width, height] of sizes) {
    const ctx = await visualContext(browser, { viewport: { width, height }, colorScheme: "light" });
    const page = await ctx.newPage();
    await page.clock.setFixedTime(FIXED_NOW);
    for (const [name, path] of [["home", "/en"], ["about", "/en/about"], ["contact", "/en/contact"]]) {
      await page.goto(`${B}${path}`, { waitUntil: "load" });
      await shot(`site-${name}-${label}`, page, { full: true, mask: ["time", "[data-visual-mask]", "iframe"] });
    }
    await ctx.close();
  }

  for (const dark of [false, true]) {
    const mode = dark ? "dark" : "light";
    console.log(`▸ admin (${mode})`);
    const ctx = await visualContext(browser, { viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript((d) => { try { localStorage.setItem("ep3-tour-offered", "1"); localStorage.setItem("ep-admin-mode", "pro"); localStorage.setItem("ep3-dark", d ? "1" : "0"); } catch { /* */ } }, dark);
    await ctx.request.post(`${B}/api/admin/login`, { data: { password: PASSWORD } });
    const page = await ctx.newPage();
    await page.clock.setFixedTime(FIXED_NOW);
    // Numbers, dates and charts change from run to run: masked.
    const dynamic = ["time", "[data-visual-mask]", ".az-kpi", "canvas", "svg.az-chart", ".az-spark", "[data-relative-time]"];
    for (const tab of ["overview", "pages", "appearance", "code", "seo", "settings"]) {
      await page.goto(`${B}/en/admin?tab=${tab}`, { waitUntil: "load" });
      await until(async () => !(await page.getByText("Loading…", { exact: true }).count()), 10000);
      await shot(`admin-${tab}-${mode}`, page, { mask: dynamic });
    }
    // New page dialog.
    await page.goto(`${B}/en/admin?tab=pages`, { waitUntil: "load" });
    await page.getByRole("button", { name: "New page" }).first().click();
    await page.getByRole("dialog").getByText("Start from").waitFor();
    await page.getByRole("dialog").getByText("A ready layout").click();
    await shot(`admin-new-page-${mode}`, page, { mask: dynamic });

    // The editor (home page), Structure and Add, a selected block.
    const pages = (await (await ctx.request.get(`${B}/api/admin/pages`)).json()).pages;
    const home = pages.find((p) => p.slug === "");
    await page.goto(`${B}/en/admin/pages/${home.id}`, { waitUntil: "load" });
    const canvas = page.locator('iframe.ed-frame:not([aria-hidden="true"])').contentFrame();
    await canvas.locator("[data-ep-block-id]").first().waitFor({ timeout: 30000 });
    await shot(`editor-${mode}`, page, { mask: [...dynamic, ".ed-save"] });
    await page.locator(".ed-left-tabs").getByRole("tab", { name: "Add" }).click();
    await shot(`editor-add-panel-${mode}`, page, { mask: [...dynamic, ".ed-save"] });
    await canvas.locator("[data-ep-block-id]").nth(1).click({ position: { x: 30, y: 30 } });
    await wait(400);
    await shot(`editor-selected-${mode}`, page, { mask: [...dynamic, ".ed-save"] });
    await ctx.close();
  }

  console.log("▸ editor on a phone");
  const phone = await visualContext(browser, { viewport: { width: 390, height: 844 } });
  await phone.addInitScript(() => { try { localStorage.setItem("ep3-tour-offered", "1"); localStorage.setItem("ep3-dark", "0"); } catch { /* */ } });
  await phone.request.post(`${B}/api/admin/login`, { data: { password: PASSWORD } });
  const pp = await phone.newPage();
  await pp.clock.setFixedTime(FIXED_NOW);
  const list = (await (await phone.request.get(`${B}/api/admin/pages`)).json()).pages;
  await pp.goto(`${B}/en/admin/pages/${list.find((p) => p.slug === "about").id}`, { waitUntil: "load" });
  await pp.locator('iframe.ed-frame:not([aria-hidden="true"])').contentFrame().locator("[data-ep-block-id]").first().waitFor({ timeout: 30000 });
  await shot("editor-mobile", pp, { mask: [".ed-save"] });
  await pp.getByRole("tab", { name: "Structure" }).first().click();
  await shot("editor-mobile-structure", pp, { mask: [".ed-save"] });
  await phone.close();
} catch (e) {
  crashed = e;
  console.log("  ✗ crashed:", e?.stack ?? e);
} finally {
  await browser.close().catch(() => {});
  if (server) { if (crashed) console.log("--- server log tail ---\n" + server.log().slice(-3000)); server.kill(); }
}
const bad = results.filter((r) => !["ok", "updated"].includes(r.status));
console.log(`\n${results.length} shots: ${results.filter((r) => r.status === "ok").length} match, ${results.filter((r) => r.status === "updated").length} updated, ${bad.length} differ or missing`);
if (crashed || bad.length) { if (bad.length) console.log(`See ${OUT_DIR} (baseline, actual, diff).`); process.exit(1); }
