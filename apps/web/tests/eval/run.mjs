#!/usr/bin/env node
/**
 * 4.0 AI and import eval set: four real website templates (Start Bootstrap, MIT, images made small) and a score for
 * how well EdgePress rebuilds each one.
 *
 *  Template import (no AI, the same every run; in CI): each template ZIP goes through AI Studio › Use a ready-made
 *  template in a real browser, and the drafts it makes are scored against the template itself:
 *   - text: share of the template's headings, paragraphs and buttons (outside its menu and footer) found in the
 *     new pages;
 *   - sections: blocks on the new home page against the template's sections;
 *   - colour: the design draft's accent against the template's primary colour (RGB distance).
 *  A score below tests/eval/thresholds.json fails the run.
 *
 *  Mockup with a model (--model; costs a few cents per template): a screenshot of each template's home page goes
 *  through Build from mockup with the provider in EVAL_AI_PROVIDER (default openai) and the key in EVAL_AI_KEY,
 *  scored the same way (reported; it fails only below the "model" thresholds). --fake answers with a recorded
 *  reply instead of a model, to test this script without a key.
 *
 *   node tests/eval/run.mjs --prod [--no-build] [--model [--fake]] [--only=agency]
 * The report: tests/eval/output/report.json and report.md (CI adds it to the run summary).
 */
import { execSync, spawn } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");

const APP = join(import.meta.dirname, "..", "..");
const TEMPLATES = join(import.meta.dirname, "templates");
const OUT = join(import.meta.dirname, "output");
const THRESHOLDS = JSON.parse(readFileSync(join(import.meta.dirname, "thresholds.json"), "utf8"));
const MODEL = process.argv.includes("--model");
const FAKE = process.argv.includes("--fake");
const ONLY = (process.argv.find((a) => a.startsWith("--only=")) ?? "").slice(7);
const PASSWORD = "eval-password-123";
const SETUP_TOKEN = "eval-setup-token-not-for-production-123456";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000, step = 300) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch { /* retry */ } await wait(step); }
  return null;
}

// ── Scores ───────────────────────────────────────────────
const norm = (s) => String(s).toLowerCase().replace(/&amp;/g, "&").replace(/&[a-z#0-9]+;/g, " ").replace(/<[^>]+>/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
function hex(c) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(c).trim()) ?? /^#?([0-9a-f]{3})$/i.exec(String(c).trim());
  if (m) { const h = m[1].length === 3 ? m[1].split("").map((x) => x + x).join("") : m[1]; return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); }
  const rgb = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(String(c));
  return rgb ? [1, 2, 3].map((i) => Number(rgb[i])) : null;
}
const distance = (a, b) => { const x = hex(a), y = hex(b); return x && y ? Math.round(Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2])) : null; };
function score(truth, pages, accent, forms = []) {
  // A template's forms become forms of the site (their labels and buttons live there, not in the page).
  const text = norm(JSON.stringify([pages.map((p) => p.blocks ?? []), forms]));
  const found = truth.phrases.filter((p) => text.includes(norm(p)));
  const home = pages.find((p) => p.mockup || /index|home/i.test(p.slug ?? "")) ?? pages[0];
  return {
    text: truth.phrases.length ? +(found.length / truth.phrases.length).toFixed(3) : 1,
    missing: truth.phrases.filter((p) => !found.includes(p)).slice(0, 8),
    sections: { template: truth.sections, made: home?.blocks?.length ?? 0, ratio: truth.sections ? +((home?.blocks?.length ?? 0) / truth.sections).toFixed(2) : 1 },
    colour: { template: truth.primary, made: accent ?? null, distance: distance(truth.primary, accent ?? "") },
  };
}
function verdict(s, t) {
  const why = [];
  if (s.text < t.text) why.push(`text ${s.text} < ${t.text}`);
  if (s.sections.ratio < t.sectionsMin) why.push(`sections ${s.sections.ratio} < ${t.sectionsMin}`);
  if (s.colour.distance === null || s.colour.distance > t.colourMax) why.push(`colour distance ${s.colour.distance} > ${t.colourMax}`);
  return why;
}

// ── A ZIP of a folder (stored, no compression: the reader handles both) ──
function crc32(buf) { let c, crc = 0xffffffff; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
function zipFolder(dir) {
  const files = [];
  const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else files.push({ name: relative(dir, p).split("\\").join("/"), data: readFileSync(p) }); } };
  walk(dir);
  const parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name), crc = crc32(f.data);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(crc, 14); local.writeUInt32LE(f.data.length, 18); local.writeUInt32LE(f.data.length, 22); local.writeUInt16LE(name.length, 26);
    parts.push(local, name, f.data);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(crc, 16); c.writeUInt32LE(f.data.length, 20); c.writeUInt32LE(f.data.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += 30 + name.length + f.data.length;
  }
  const size = central.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...central, end]);
}

// ── Ground truth: the template's own home page, laid out with its scripts off ──
async function truthOf(browser, dir) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, javaScriptEnabled: false });
  await ctx.route(/^https?:/, (r) => r.abort()); // no fonts or CDNs: the same every run
  const page = await ctx.newPage();
  await page.goto(`file://${join(dir, "index.html")}`, { waitUntil: "load" });
  const truth = await page.evaluate(() => {
    const visible = (el) => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return s.display !== "none" && s.visibility !== "hidden" && r.width > 0 && r.height > 0; };
    const outside = (el) => !el.closest("nav, footer, .modal, [aria-hidden=true]");
    const phrases = [];
    for (const el of document.querySelectorAll("h1, h2, h3, h4, p, .btn, button, li")) {
      if (!visible(el) || !outside(el) || el.querySelector("h1, h2, h3, h4, p, li")) continue;
      let t = (el.innerText || "").replace(/\s+/g, " ").trim();
      if (t.length < 4) continue;
      if (t.length > 70) t = t.slice(0, 70).replace(/\s+\S*$/, "");
      if (!phrases.includes(t)) phrases.push(t);
    }
    const sections = [...document.querySelectorAll("body > header, body > section, main > section, body > div > section, header.masthead")].filter(visible).length || 1;
    const root = getComputedStyle(document.documentElement);
    const primary = root.getPropertyValue("--bs-primary").trim() || (document.querySelector(".btn-primary") ? getComputedStyle(document.querySelector(".btn-primary")).backgroundColor : "");
    return { phrases: phrases.slice(0, 40), sections, primary };
  });
  const shot = await page.screenshot({ fullPage: true, type: "jpeg", quality: 80, clip: undefined });
  await ctx.close();
  return { ...truth, shot };
}

let server;
async function boot(fakeAi) {
  const port = Number(process.env.EP_EVAL_PORT || 3600 + (process.pid % 50)); // below 3659, which Next.js refuses (reserved)
  const B = `http://localhost:${port}`;
  const env = { ...process.env, EDGEPRESS_STORAGE: "fs", EDGEPRESS_MEDIA: "fs", DATA_DIR: mkdtempSync(join(tmpdir(), "ep-eval-")), ADMIN_SECRET: "eval-secret-not-for-production-1234567890", SETUP_TOKEN, EDGEPRESS_INSECURE_HTTP: "1", NEXT_TELEMETRY_DISABLED: "1",
    ...(fakeAi ? { NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${join(import.meta.dirname, "fake-model.mjs")}`.trim() } : {}) };
  const prod = !!process.env.CI || process.argv.includes("--prod");
  if (prod && !process.argv.includes("--no-build")) execSync("npm run build", { cwd: APP, env, stdio: "inherit" });
  server = spawn(process.execPath, [join(APP, "node_modules", "next", "dist", "bin", "next"), prod ? "start" : "dev", ...(prod ? [] : ["--webpack"]), "-p", String(port)], { cwd: APP, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  server.stdout.on("data", (d) => (log += d));
  server.stderr.on("data", (d) => (log += d));
  server.log = () => log;
  if (!(await until(async () => (await fetch(`${B}/api/setup`)).ok, 180000, 1000))) throw new Error("server did not start\n" + log.slice(-3000));
  return B;
}

mkdirSync(OUT, { recursive: true });
const names = readdirSync(TEMPLATES).filter((n) => statSync(join(TEMPLATES, n)).isDirectory() && (!ONLY || n === ONLY)).sort();
const browser = await chromium.launch();
const rows = [];
let crashed = null;
try {
  const truths = {};
  for (const n of names) truths[n] = await truthOf(browser, join(TEMPLATES, n));
  const B = await boot(MODEL && FAKE);
  for (const n of names) {
    // A fresh site per template: the scores never mix.
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(() => { try { localStorage.setItem("ep3-tour-offered", "1"); } catch { /* */ } });
    const api = ctx.request;
    if (!rows.length) await api.post(`${B}/api/setup`, { data: { siteName: "Eval", password: PASSWORD, setupToken: SETUP_TOKEN } });
    await api.post(`${B}/api/admin/login`, { data: { password: PASSWORD } });
    const before = new Set(((await (await api.get(`${B}/api/admin/pages`)).json()).pages ?? []).map((p) => p.id));
    const formsBefore = new Set(((await (await api.get(`${B}/api/admin/forms`)).json()).forms ?? []).map((f) => f.slug));
    const t0 = Date.now();
    if (!MODEL) {
      const zip = join(mkdtempSync(join(tmpdir(), "ep-eval-zip-")), `${n}.zip`);
      writeFileSync(zip, zipFolder(join(TEMPLATES, n)));
      const page = await ctx.newPage();
      await page.goto(`${B}/en/admin?tab=studio`, { waitUntil: "domcontentloaded", timeout: 120000 });
      const upload = page.locator("input[data-template-upload]");
      await until(async () => (await upload.count()) === 1, 60000);
      await page.getByLabel("I have the right to copy this site").check();
      await upload.setInputFiles(zip);
      await until(async () => (await page.locator("table tbody tr").count()) > 0, 120000);
      await page.getByRole("button", { name: /Create drafts/ }).click();
      const keep = page.getByRole("button", { name: /Keep the old addresses/ });
      if (await keep.isVisible({ timeout: 3000 }).catch(() => false)) await keep.click();
      await until(async () => (await page.locator("text=The clone is ready to review").count()) === 1, 180000);
      await page.close();
    } else {
      if (!FAKE) {
        const provider = process.env.EVAL_AI_PROVIDER || "openai";
        const key = process.env.EVAL_AI_KEY || "";
        if (!key) throw new Error("--model needs EVAL_AI_KEY (or --fake)");
        await api.post(`${B}/api/admin/ai`, { data: { config: { enabled: true, defaultProvider: provider, keys: { [provider]: key } } } });
      } else await api.post(`${B}/api/admin/ai`, { data: { config: { enabled: true, defaultProvider: "openai", keys: { openai: "sk-fake-eval" } } } });
      const r = await api.post(`${B}/api/admin/ai/mockup`, { multipart: { action: "page", locale: "en", design: "1", desktop: { name: `${n}.jpg`, mimeType: "image/jpeg", buffer: truths[n].shot } }, timeout: 300000 });
      if (!r.ok()) throw new Error(`${n}: mockup failed ${r.status()} ${(await r.text()).slice(0, 300)}`);
    }
    const seconds = Math.round((Date.now() - t0) / 100) / 10;
    const made = ((await (await api.get(`${B}/api/admin/pages`)).json()).pages ?? []).filter((p) => !before.has(p.id)).map((p) => ({ ...p, blocks: p.staged?.blocks ?? p.blocks }));
    const theme = await (await api.get(`${B}/api/admin/theme`)).json();
    const forms = ((await (await api.get(`${B}/api/admin/forms`)).json()).forms ?? []).filter((f) => !formsBefore.has(f.slug));
    const s = score(truths[n], made, theme.draft?.theme?.colors?.accent, forms);
    const t = (MODEL ? THRESHOLDS.model : THRESHOLDS.template)[n] ?? (MODEL ? THRESHOLDS.model : THRESHOLDS.template).default;
    const why = FAKE ? [] : verdict(s, t);
    rows.push({ template: n, mode: MODEL ? (FAKE ? "model (fake)" : `model (${process.env.EVAL_AI_PROVIDER || "openai"})`) : "template import", pages: made.length, seconds, ...s, thresholds: t, pass: !why.length, why });
    console.log(`  ${why.length ? "✗" : "✓"} ${n}: text ${s.text}, sections ${s.sections.made}/${s.sections.template}, colour Δ${s.colour.distance} (${s.colour.made} vs ${s.colour.template}), ${made.length} pages, ${seconds}s${why.length ? ` — ${why.join("; ")}` : ""}`);
    // Clean up for the next template: its pages go to the Trash forever, its design draft is dropped.
    for (const p of made) await api.delete(`${B}/api/admin/pages/${p.id}?force=1`).catch(() => {});
    await api.post(`${B}/api/admin/theme`, { data: { action: "discard" } });
    await ctx.close();
  }
} catch (e) {
  crashed = e;
  console.log("  ✗ crashed:", e?.stack ?? e);
} finally {
  await browser.close().catch(() => {});
  if (server) { if (crashed) console.log("--- server log tail ---\n" + server.log().slice(-3000)); server.kill(); }
}
const md = [
  `| Template | Mode | Text | Sections (made/template) | Colour Δ | Pages | Time | Result |`,
  `|---|---|---|---|---|---|---|---|`,
  ...rows.map((r) => `| ${r.template} | ${r.mode} | ${Math.round(r.text * 100)}% | ${r.sections.made}/${r.sections.template} | ${r.colour.distance ?? "–"} | ${r.pages} | ${r.seconds}s | ${r.pass ? "pass" : `fail: ${r.why.join("; ")}`} |`),
].join("\n");
writeFileSync(join(OUT, MODEL ? "report-model.json" : "report.json"), JSON.stringify(rows, null, 2));
writeFileSync(join(OUT, MODEL ? "report-model.md" : "report.md"), md + "\n");
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### EdgePress eval: ${MODEL ? "mockup with a model" : "template import"}\n\n${md}\n\n`);
console.log(`\n${md}`);
if (crashed || rows.some((r) => !r.pass) || rows.length !== names.length) process.exit(1);
