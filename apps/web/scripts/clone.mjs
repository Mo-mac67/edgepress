#!/usr/bin/env node
/**
 * EdgePress site clone, capture step (3.8). Runs on your own computer, so it costs nothing on Cloudflare:
 *
 *   npm run clone -- https://old-site.example            up to 20 pages
 *   npm run clone -- https://old-site.example --pages 60
 *   npm run clone -- https://old-site.example --login    sign in yourself in a browser window first
 *   npm run clone -- https://old-site.example --user me  a site behind a browser password prompt (asked here, hidden)
 *
 * It opens each page in a real browser (Playwright, already in this project), reads its design, menu, sections,
 * text and pictures with src/lib/clone/capture-script.js, takes a desktop and a phone screenshot, downloads the
 * pictures and fonts, and writes one ZIP. Upload that ZIP in Admin › AI Studio › Clone a site.
 *
 * Passwords are never written anywhere: with --login you type them into the site yourself; with --user the
 * password stays in memory for this run only. robots.txt is respected. Pages are read one at a time with a pause.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import { deflateRawSync } from "node:zlib";

const HERE = dirname(fileURLToPath(import.meta.url));
const CAPTURE = join(HERE, "..", "src", "lib", "clone", "capture-script.js");
export const FORMAT = "edgepress-clone";
const TOOL = "4.1.0-rc.1";
const LIMITS = { pages: 200, assetBytes: 15 * 1024 * 1024, totalBytes: 400 * 1024 * 1024, shotHeight: 14000 };

// ─── ZIP writer (stored + deflate, CRC-32), enough for one package ────────────────
const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
export function crc32(bytes) { let c = 0xffffffff; for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
/** entries: [{ name, data: Uint8Array|string, store?: boolean }] → ZIP bytes. */
export function writeZip(entries, when = new Date()) {
  const enc = new TextEncoder(), locals = [], centrals = [];
  const dosTime = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
  const dosDate = ((Math.max(1980, when.getFullYear()) - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(enc.encode(e.name));
    const raw = Buffer.from(typeof e.data === "string" ? enc.encode(e.data) : e.data);
    const packed = e.store ? raw : deflateRawSync(raw, { level: 6 });
    const method = e.store || packed.length >= raw.length ? 0 : 8;
    const body = method ? packed : raw;
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(method, 8);
    local.writeUInt16LE(dosTime, 10); local.writeUInt16LE(dosDate, 12); local.writeUInt32LE(crc, 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(method, 10);
    central.writeUInt16LE(dosTime, 12); central.writeUInt16LE(dosDate, 14); central.writeUInt32LE(crc, 16); central.writeUInt32LE(body.length, 20); central.writeUInt32LE(raw.length, 24); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, name, body);
    centrals.push(central, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, end]));
}

// robots.txt, sitemaps and addresses: shared with the cloud capture (src/lib/clone/robots.mjs).
import { normalizeUrl, parseRobots, robotsAllows, sitemapUrls } from "../src/lib/clone/robots.mjs";
export { normalizeUrl, parseRobots, robotsAllows, sitemapUrls };
const sameSite = (a, b) => { try { return new URL(a).hostname.replace(/^www\./, "") === new URL(b).hostname.replace(/^www\./, ""); } catch { return false; } };
const hash = (s) => createHash("sha256").update(s).digest("hex").slice(0, 24);

// ─── assets ─────────────────────────────────────────────────
const EXT_BY_TYPE = { "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/webp": "webp", "image/avif": "avif", "image/svg+xml": "svg", "image/x-icon": "ico", "image/vnd.microsoft.icon": "ico", "font/woff2": "woff2", "font/woff": "woff", "font/ttf": "ttf", "font/otf": "otf", "application/font-woff": "woff", "application/font-woff2": "woff2", "application/x-font-ttf": "ttf", "video/mp4": "mp4", "video/webm": "webm" };
/** Every picture, font and video address a capture refers to. */
export function assetUrls(cap) {
  const out = new Set();
  const add = (u) => { if (typeof u === "string" && /^https?:\/\//.test(u)) out.add(u.split("#")[0]); };
  const fromCss = (css) => { for (const m of String(css ?? "").matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) if (!/^data:/.test(m[1])) add(m[1]); };
  add(cap.meta?.ogImage); add(cap.meta?.icon); add(cap.header?.logo?.src);
  for (const f of cap.design?.fonts ?? []) { const best = f.urls.find((u) => /\.woff2(\?|$)/i.test(u)) ?? f.urls.find((u) => /\.woff(\?|$)/i.test(u)) ?? f.urls[0]; add(best); }
  fromCss(cap.baseCss);
  for (const s of cap.sections ?? []) {
    for (const i of s.images ?? []) add(i.src);
    for (const b of s.bgImages ?? []) add(b);
    for (const it of s.items ?? []) add(it.img?.src);
    for (const f of s.frames ?? []) { if (f.tag === "video") add(f.src); add(f.poster); }
    fromCss(s.css);
    for (const m of String(s.html ?? "").matchAll(/\s(?:src|poster|data-src)="([^"]+)"/g)) add(m[1]);
    for (const m of String(s.html ?? "").matchAll(/\ssrcset="([^"]+)"/g)) for (const part of m[1].split(",")) add(part.trim().split(/\s+/)[0]);
    fromCss(String(s.html ?? "").match(/style="[^"]*"/g)?.join(" "));
  }
  return [...out].filter((u) => /\.(jpe?g|png|gif|webp|avif|svg|ico|woff2?|ttf|otf|mp4|webm)(\?|$)/i.test(u) || !/\.(css|js|html?|php|json)(\?|$)/i.test(u));
}

// ─── terminal helpers ───────────────────────────────────────
function args(argv) {
  const o = { url: "", pages: 20, login: false, user: "", out: "", delay: 800, yes: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--pages") o.pages = Math.max(1, Math.min(LIMITS.pages, Number(argv[++i]) || 20));
    else if (a === "--login") o.login = true;
    else if (a === "--user") o.user = String(argv[++i] ?? "");
    else if (a === "--out") o.out = String(argv[++i] ?? "");
    else if (a === "--delay") o.delay = Math.max(0, Number(argv[++i]) || 0);
    else if (a === "--yes" || a === "-y") o.yes = true;
    else if (a === "--help" || a === "-h") o.help = true;
    else if (!a.startsWith("--") && !o.url) o.url = a;
  }
  return o;
}
function ask(question, hidden = false) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) { const write = rl._writeToOutput?.bind(rl); rl._writeToOutput = (s) => { if (write && /\n|\r/.test(s)) write(s); else if (write && s.startsWith(question)) write(question); }; }
    rl.question(question, (answer) => { rl.close(); if (hidden) process.stdout.write("\n"); resolve(answer); });
  });
}
const log = (...m) => console.log("·", ...m);

const DISCLAIMER = `
EdgePress clone: before you start
  • Clone only a site you own or have the right to copy (your old site, a client's site with permission,
    a template you bought). You are responsible for how you use what is copied.
  • Text and pictures are copied as they are. Scripts, trackers and the site's forms' destinations are not.
  • Sign-in, password and payment forms are never recreated as working forms.
`;

async function main() {
  const o = args(process.argv.slice(2));
  if (o.help || !o.url) {
    console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("*/")[0].replace(/^#!.*\n\/\*\*?/, "").replace(/^ \* ?/gm, ""));
    process.exit(o.help ? 0 : 1);
  }
  const start = normalizeUrl(/^https?:\/\//.test(o.url) ? o.url : `https://${o.url}`);
  if (!start) { console.error("That address could not be read."); process.exit(1); }
  console.log(DISCLAIMER);
  if (!o.yes && !/^y(es)?$/i.test((await ask("I have the right to copy this site [y/N]: ")).trim())) { console.log("Stopped."); process.exit(1); }

  let playwright;
  try { playwright = await import("playwright"); } catch { console.error("Playwright is missing: run `npm install` in this folder first."); process.exit(1); }
  const password = o.user ? await ask(`Password for ${o.user} (hidden, not saved): `, true) : "";
  const browser = await playwright.chromium.launch({ headless: !o.login });
  const ua = (await (await browser.newContext()).newPage().then(async (p) => { const v = await p.evaluate(() => navigator.userAgent); await p.context().close(); return v; })).replace("HeadlessChrome", "Chrome") + " EdgePressClone/" + TOOL;
  let context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, userAgent: ua, ...(o.user ? { httpCredentials: { username: o.user, password } } : {}) });

  if (o.login) {
    const p = await context.newPage();
    await p.goto(start, { waitUntil: "domcontentloaded" }).catch(() => {});
    console.log("\nA browser window is open. Sign in there as you normally do, then come back here.");
    await ask("Press Enter when you are signed in… ");
    // The session moves to a hidden browser in memory only (never written to disk).
    const state = await context.storageState();
    await p.close();
    await browser.close();
    const headless = await playwright.chromium.launch({ headless: true });
    context = await headless.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, userAgent: ua, storageState: state });
  }

  const req = context.request;
  const origin = new URL(start).origin;
  // robots.txt
  let rules = [], sitemaps = [];
  try { const r = await req.get(`${origin}/robots.txt`, { timeout: 15000 }); if (r.ok()) ({ rules, sitemaps } = parseRobots(await r.text())); } catch { /* none */ }
  const skipped = [];
  const queue = [start], seen = new Set([start]);
  // Sitemaps add pages the menu does not link to.
  for (const sm of sitemaps.length ? sitemaps : [`${origin}/sitemap.xml`]) {
    try {
      const r = await req.get(new URL(sm, origin).href, { timeout: 15000 });
      if (!r.ok()) continue;
      let urls = sitemapUrls(await r.text());
      // A sitemap index: read the first few sitemaps it lists.
      if (urls.some((u) => /\.xml(\?|$)/i.test(u))) {
        const inner = [];
        for (const u of urls.filter((u) => /\.xml(\?|$)/i.test(u)).slice(0, 5)) { try { const r2 = await req.get(new URL(u, origin).href, { timeout: 15000 }); if (r2.ok()) inner.push(...sitemapUrls(await r2.text())); } catch { /* skip */ } }
        urls = inner;
      }
      for (const u of urls) { const n = normalizeUrl(u, origin); if (n && sameSite(n, start) && !seen.has(n)) { seen.add(n); queue.push(n); } }
    } catch { /* no sitemap */ }
  }

  const entries = [], pages = [], assetQueue = new Set();
  const page = await context.newPage();
  const capture = readFileSync(CAPTURE, "utf8");
  while (queue.length && pages.length < o.pages) {
    const url = queue.shift();
    const path = new URL(url).pathname + new URL(url).search;
    if (!robotsAllows(rules, path)) { skipped.push({ url, reason: "robots.txt asks robots not to read this page" }); continue; }
    log(`page ${pages.length + 1}/${o.pages}: ${url}`);
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      const res = await page.goto(url, { waitUntil: "networkidle", timeout: 45000 }).catch(() => page.goto(url, { waitUntil: "load", timeout: 45000 }));
      if (!res) { skipped.push({ url, reason: "no answer" }); continue; }
      if (res.status() >= 400) { skipped.push({ url, reason: `HTTP ${res.status()}` }); continue; }
      if (!/text\/html|application\/xhtml/i.test(res.headers()["content-type"] ?? "")) { skipped.push({ url, reason: "not a web page" }); continue; }
      if (!sameSite(page.url(), start)) { skipped.push({ url, reason: `leads to another site (${new URL(page.url()).hostname})` }); continue; }
      // Lazy pictures appear when scrolled into view.
      await page.evaluate(async () => { for (let y = 0; y < document.documentElement.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); } window.scrollTo(0, 0); });
      await page.waitForTimeout(500);
      // Another site's stylesheets cannot be read inside the page: fetched here and put inline.
      const links = await page.evaluate(() => [...document.querySelectorAll('link[rel~="stylesheet"][href]')].map((l, i) => { l.setAttribute("data-ep-i", String(i)); return { i, href: l.href }; }).filter((l) => new URL(l.href).origin !== location.origin));
      for (const l of links) {
        try {
          const r = await req.get(l.href, { timeout: 15000 });
          if (!r.ok()) continue;
          const text = (await r.text()).replace(/url\(\s*["']?([^"')]+)["']?\s*\)/g, (m, u) => (/^data:/.test(u) ? m : `url("${new URL(u, l.href).href}")`));
          await page.evaluate(({ i, text }) => { const old = document.querySelector(`link[data-ep-i="${i}"]`); if (!old) return; const s = document.createElement("style"); s.textContent = text; old.replaceWith(s); }, { i: l.i, text });
        } catch { /* left as it is */ }
      }
      const cap = await page.evaluate(capture);
      const n = pages.length + 1;
      // Very long pages are cut at 14,000 px (the screenshots guide the AI, the content comes from the capture).
      const shot = async (width) => {
        const height = await page.evaluate(() => document.documentElement.scrollHeight).catch(() => 0);
        return page.screenshot({ type: "jpeg", quality: 70, fullPage: true, timeout: 60000, ...(height > LIMITS.shotHeight ? { clip: { x: 0, y: 0, width, height: LIMITS.shotHeight } } : {}) }).catch((e) => { console.warn("  screenshot:", String(e?.message ?? e).split("\n")[0]); return null; });
      };
      const desktop = await shot(1440);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(400);
      const mobile = await shot(390);
      entries.push({ name: `pages/${n}.json`, data: JSON.stringify(cap) });
      if (desktop) entries.push({ name: `shots/${n}-desktop.jpg`, data: desktop, store: true });
      if (mobile) entries.push({ name: `shots/${n}-mobile.jpg`, data: mobile, store: true });
      pages.push({ n, url, path: new URL(url).pathname, title: cap.meta?.title ?? "", file: `pages/${n}.json`, shots: { desktop: desktop ? `shots/${n}-desktop.jpg` : null, mobile: mobile ? `shots/${n}-mobile.jpg` : null }, sections: cap.sections?.length ?? 0 });
      for (const a of assetUrls(cap)) assetQueue.add(a);
      for (const l of cap.links ?? []) { const u = normalizeUrl(l, url); if (u && sameSite(u, start) && !seen.has(u)) { seen.add(u); queue.push(u); } }
    } catch (e) {
      skipped.push({ url, reason: String(e?.message ?? e).split("\n")[0].slice(0, 200) });
    }
    if (o.delay) await page.waitForTimeout(o.delay);
  }
  if (queue.length) skipped.push(...queue.slice(0, 200).map((url) => ({ url, reason: `not read: the limit is ${o.pages} pages (use --pages)` })));

  // Pictures, fonts and videos, each once.
  const assets = {};
  let total = 0, i = 0;
  for (const url of assetQueue) {
    i++;
    if (i % 25 === 0) log(`files ${i}/${assetQueue.size}`);
    try {
      const r = await req.get(url, { timeout: 30000 });
      if (!r.ok()) { skipped.push({ url, reason: `file: HTTP ${r.status()}` }); continue; }
      const type = (r.headers()["content-type"] ?? "").split(";")[0].trim().toLowerCase();
      const fromName = (/\.([a-z0-9]{2,5})(?:\?|$)/i.exec(new URL(url).pathname)?.[1] ?? "").toLowerCase();
      const ext = EXT_BY_TYPE[type] ?? (["jpg", "jpeg", "png", "gif", "webp", "avif", "svg", "ico", "woff2", "woff", "ttf", "otf", "mp4", "webm"].includes(fromName) ? fromName.replace("jpeg", "jpg") : "");
      if (!ext) { skipped.push({ url, reason: `file: not a picture, font or video (${type || "unknown type"})` }); continue; }
      const body = await r.body();
      if (body.length > LIMITS.assetBytes) { skipped.push({ url, reason: "file larger than 15 MB" }); continue; }
      if (total + body.length > LIMITS.totalBytes) { skipped.push({ url, reason: "package size limit (400 MB) reached" }); continue; }
      total += body.length;
      const name = `assets/${hash(url)}.${ext}`;
      assets[url] = name;
      entries.push({ name, data: body, store: /^(jpg|png|gif|webp|avif|woff2|woff|mp4|webm)$/.test(ext) });
    } catch (e) { skipped.push({ url, reason: `file: ${String(e?.message ?? e).split("\n")[0].slice(0, 120)}` }); }
  }
  await context.browser()?.close().catch(() => {});

  const host = new URL(start).hostname.replace(/^www\./, "");
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "").replace(/(\d{8})(\d{4})/, "$1-$2");
  const manifest = { format: FORMAT, version: 1, tool: TOOL, source: origin, startUrl: start, createdAt: new Date().toISOString(), login: o.login || !!o.user, pages, skipped, robots: { rules: rules.length, sitemaps } };
  entries.unshift({ name: "manifest.json", data: JSON.stringify(manifest, null, 2) }, { name: "assets.json", data: JSON.stringify(assets) });
  const out = o.out || `clone-${host}-${stamp}.zip`;
  writeFileSync(out, writeZip(entries));
  console.log(`\nDone: ${pages.length} page(s), ${Object.keys(assets).length} file(s), ${skipped.length} note(s).`);
  console.log(`Package: ${out}`);
  console.log("Next: Admin › AI Studio › Clone a site › Upload package.");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main().catch((e) => { console.error(e?.stack ?? e); process.exit(1); });
