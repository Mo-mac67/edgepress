#!/usr/bin/env node
/**
 * 4.0: records the short screen recordings of Help & guide (public/help/<flow>-<lang>.mp4 and a poster .jpg), in
 * English and in Persian (the admin in that language). Each flow runs on a fresh site (production build).
 *   npm run build && node scripts/record-help.mjs [--only=templates,edit] [--lang=fa]
 * Needs ffmpeg. The site, people and businesses in the recordings are made up.
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");

const APP = join(import.meta.dirname, "..");
const OUT = join(APP, "public", "help");
const ONLY = (process.argv.find((a) => a.startsWith("--only=")) ?? "").slice(7).split(",").filter(Boolean);
const LANGS = (process.argv.find((a) => a.startsWith("--lang=")) ?? "--lang=en,fa").slice(7).split(",");
const PASSWORD = "help-recording-password-1";
const SETUP_TOKEN = "help-setup-token-not-for-production-123456";
const SECRET = "help-secret-not-for-production-1234567890ab";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 20000, step = 250) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch { /* retry */ } await wait(step); }
  return null;
}

// The admin's Persian: shipped catalog plus the hand-written frame (keys are the English text).
const FA = (() => {
  const dir = join(APP, "src", "components", "admin");
  const cat = JSON.parse(readFileSync(join(dir, "i18n-fa-catalog.json"), "utf8"));
  const src = readFileSync(join(dir, "i18n-fa.ts"), "utf8");
  const frame = {};
  for (const m of src.matchAll(/(?:^|[\s{,])(?:"((?:[^"\\]|\\.)*)"|([A-Za-z]\w*))\s*:\s*"((?:[^"\\]|\\.)*)"/gm)) frame[m[1] ?? m[2]] = m[3];
  return { ...cat, ...frame };
})();

/** A visible pointer and click ripple (Playwright's video has none). Top window only; it survives navigation. */
const CURSOR = () => {
  if (window.top !== window) return;
  const start = () => {
    const c = document.createElement("div");
    c.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M5 2.5l14 8.2-6.3 1.6-3 6.2z" fill="#16181d" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    let pos = { x: 640, y: 420 };
    try { pos = JSON.parse(sessionStorage.getItem("__cursor") || "null") ?? pos; } catch { /* */ }
    Object.assign(c.style, { position: "fixed", left: "0", top: "0", zIndex: "2147483647", pointerEvents: "none", transform: `translate(${pos.x}px,${pos.y}px)`, transition: "transform .5s cubic-bezier(.45,0,.2,1)" });
    document.documentElement.appendChild(c);
    window.__cursor = (x, y) => { c.style.transform = `translate(${x}px,${y}px)`; try { sessionStorage.setItem("__cursor", JSON.stringify({ x, y })); } catch { /* */ } };
    window.__ripple = (x, y) => {
      const r = document.createElement("div");
      Object.assign(r.style, { position: "fixed", left: `${x - 16}px`, top: `${y - 16}px`, width: "32px", height: "32px", borderRadius: "50%", background: "rgba(196,74,50,.45)", zIndex: "2147483646", pointerEvents: "none", transition: "transform .45s ease-out, opacity .45s ease-out" });
      document.documentElement.appendChild(r);
      requestAnimationFrame(() => { r.style.transform = "scale(2)"; r.style.opacity = "0"; });
      setTimeout(() => r.remove(), 500);
    };
  };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", start); else start();
};

async function boot() {
  const port = 4100 + (process.pid % 80);
  const B = `http://localhost:${port}`;
  const env = { ...process.env, EDGEPRESS_STORAGE: "fs", EDGEPRESS_MEDIA: "fs", DATA_DIR: mkdtempSync(join(tmpdir(), "ep-help-")), ADMIN_SECRET: SECRET, SETUP_TOKEN, EDGEPRESS_INSECURE_HTTP: "1", NEXT_TELEMETRY_DISABLED: "1" };
  const server = spawn(process.execPath, [join(APP, "node_modules", "next", "dist", "bin", "next"), "start", "-p", String(port)], { cwd: APP, env, stdio: "ignore" });
  if (!(await until(async () => (await fetch(`${B}/api/setup`)).ok, 120000, 1000))) throw new Error("server did not start");
  return { B, server };
}

async function record(browser, B, lang, name, flow) {
  const dir = mkdtempSync(join(tmpdir(), "ep-help-video-"));
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, recordVideo: { dir, size: { width: 1280, height: 800 } }, locale: lang === "fa" ? "fa-IR" : "en-CA" });
  await ctx.addInitScript((l) => { try { localStorage.setItem("ep3-tour-offered", "1"); localStorage.setItem("ep-admin-lang", l); } catch { /* */ } }, lang);
  await ctx.addInitScript(CURSOR);
  await ctx.request.post(`${B}/api/admin/login`, { data: { password: PASSWORD } });
  const page = await ctx.newPage();
  const t0 = Date.now();
  let from = 0;
  const T = (en) => (lang === "fa" ? FA[en] ?? en : en);
  const point = async (loc) => {
    await loc.scrollIntoViewIfNeeded().catch(() => {});
    const b = await loc.boundingBox();
    if (!b) throw new Error(`not visible: ${loc}`);
    const x = b.x + b.width / 2, y = b.y + Math.min(b.height / 2, 18);
    await page.evaluate(([px, py]) => window.__cursor?.(px, py), [x, y]);
    await wait(600);
    return { x, y };
  };
  const h = {
    page, T, wait,
    mark: () => { from = (Date.now() - t0) / 1000; },
    click: async (loc) => { const { x, y } = await point(loc); await page.evaluate(([px, py]) => window.__ripple?.(px, py), [x, y]); await loc.click(); await wait(450); },
    hover: point,
    type: async (loc, text) => { const { x, y } = await point(loc); await page.evaluate(([px, py]) => window.__ripple?.(px, py), [x, y]); await loc.click(); await page.keyboard.press("Control+A"); await page.keyboard.type(text, { delay: 55 }); await wait(350); },
    scroll: async (dy, steps = 8) => { for (let i = 0; i < steps; i++) { await page.mouse.wheel(0, dy / steps); await wait(60); } await wait(500); },
  };
  try { await flow(h); await wait(1500); }
  finally {
    const video = page.video();
    await ctx.close();
    const src = await video.path();
    mkdirSync(OUT, { recursive: true });
    const mp4 = join(OUT, `${name}-${lang}.mp4`), jpg = join(OUT, `${name}-${lang}.jpg`);
    const start = Math.max(0, from - 0.2).toFixed(2);
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-ss", start, "-i", src, "-vf", "scale=1024:-2:flags=lanczos,fps=15", "-c:v", "libx264", "-preset", "slow", "-crf", "30", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", mp4]);
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-ss", (Number(start) + (POSTER_AT[name] ?? 1)).toFixed(2), "-i", src, "-frames:v", "1", "-vf", "scale=1024:-2:flags=lanczos", "-q:v", "7", jpg]);
    rmSync(dir, { recursive: true, force: true });
    console.log(`  ✓ ${name}-${lang}.mp4 (${Math.round(statSync(mp4).size / 1024)} KB)`);
  }
}

/** The poster of each recording: a moment that shows what it is about (seconds from its start). */
const POSTER_AT = { templates: 2.5, edit: 6, reviews: 5, "gift-cards": 9 };

const allDays = Object.fromEntries(["0", "1", "2", "3", "4", "5", "6"].map((d) => [d, { start: "09:00", end: "19:00" }]));
const inDays = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

const FLOWS = {
  // Start from a template: library, preview (pages, phone), install as drafts, publish, the live site.
  templates: async ({ page, T, mark, click, scroll, wait }, { B, site }) => {
    await page.goto(`${B}/en/admin?tab=pages`, { waitUntil: "load" });
    const open = page.getByRole("button", { name: T("Site templates") });
    await open.waitFor({ timeout: 60000 });
    await wait(800);
    mark();
    await click(open);
    await page.locator(".tl-thumb").first().waitFor({ timeout: 30000 });
    await wait(1500);
    await click(page.locator(".tl-thumb").first());
    await page.locator(".tl iframe").first().waitFor({ timeout: 30000 });
    await wait(2500);
    const groups = page.locator(".tl [role=group]");
    const pages = groups.nth(0).locator("button");
    if ((await pages.count()) > 1) { await click(pages.nth(1)); await wait(2200); }
    await click(groups.nth(1).locator("button").nth(1));
    await wait(2500);
    await click(groups.nth(1).locator("button").nth(0));
    await wait(900);
    await click(page.locator(".tl .btn-primary").last());
    await wait(1400);
    await click(page.locator(".tl .btn-primary").last());
    await page.locator(".tl-done").waitFor({ timeout: 180000 });
    await wait(2200);
    await click(page.locator(".tl-done .btn-primary"));
    const ok = page.locator('[role="dialog"][aria-modal="true"] button.btn-primary').last();
    await ok.waitFor({ timeout: 10000 });
    await wait(1200);
    await click(ok);
    await wait(2600);
    await page.goto(`${B}/${site}`, { waitUntil: "load" });
    await wait(2200);
    await scroll(900, 10);
    await wait(800);
    await scroll(900, 10);
  },
  // Edit a page: type on the canvas, add a block, phone width, publish.
  edit: async ({ page, T, mark, click, type, wait }, { B, homeId }) => {
    await page.goto(`${B}/en/admin/pages/${homeId}`, { waitUntil: "load" });
    const frame = await until(async () => {
      const f = await (await page.locator("iframe.ed-frame[aria-hidden='false']").elementHandle())?.contentFrame();
      return f && (await f.locator("[data-ep-f='title']").count()) > 0 ? f : null;
    }, 90000);
    await wait(2500);
    mark();
    await type(frame.locator("[data-ep-f='title']").first(), "Calm, careful nails in North York");
    await click(page.locator(".ed-layers").first());
    await wait(900);
    await click(page.locator(".ed-layers .ed-add").first());
    await wait(1100);
    await click(page.locator(".ed-picker-item", { hasText: T("Call to action") }).first());
    await wait(1200);
    // Bring the new block into view on the canvas.
    await frame.locator("[data-ep-type='cta']").first().scrollIntoViewIfNeeded().catch(() => {});
    await wait(2000);
    await click(page.locator(".ed-devices button").nth(2));
    await wait(2600);
    await click(page.locator(".ed-devices button").nth(0));
    await wait(1200);
    await until(async () => !(await page.locator(".ed-save").innerText()).includes(T("Editing")), 15000);
    await click(page.locator(".ed-bar-end .btn-primary"));
    await wait(2500);
  },
  // Reviews: a completed visit's review waits, the owner approves it, it shows on the site.
  reviews: async ({ page, T, mark, click, hover, scroll, wait }, { B, site }) => {
    await page.goto(`${B}/en/admin?tab=booking`, { waitUntil: "load" });
    const list = page.getByRole("button", { name: T("List"), exact: true });
    await list.waitFor({ timeout: 60000 });
    await wait(800);
    mark();
    await click(list);
    await wait(1200);
    await hover(page.locator("[data-review-link]").first());
    await wait(1500);
    await click(page.getByRole("button", { name: T("Reviews"), exact: true }));
    await page.locator("[data-review]").first().waitFor({ timeout: 20000 });
    await wait(2200);
    await click(page.locator("[data-review]").first().locator(".btn-primary"));
    await wait(2200);
    await page.goto(`${B}/${site}/reviews`, { waitUntil: "load" });
    await wait(1500);
    await scroll(170, 5);
    await wait(2500);
  },
  // Gift cards: issue one, spend part of it at the counter, a visitor checks the balance.
  "gift-cards": async ({ page, T, mark, click, type, scroll, wait }, { B, site }) => {
    await page.goto(`${B}/en/admin?tab=booking`, { waitUntil: "load" });
    const view = page.getByRole("button", { name: T("Gift cards"), exact: true });
    await view.waitFor({ timeout: 60000 });
    await wait(800);
    mark();
    await click(view);
    await page.locator("[data-gift-issue]").waitFor({ timeout: 20000 });
    await wait(1200);
    const issue = page.locator("[data-gift-issue]");
    await type(issue.locator("input").first(), "50");
    await type(issue.locator("input").nth(1), "Lea");
    await click(issue.locator("button[type=submit]"));
    const issued = page.locator("[data-gift-issued]");
    await issued.waitFor({ timeout: 10000 });
    await wait(1800);
    const code = (await issued.innerText()).trim();
    const spend = page.locator("[data-gift-redeem]");
    await type(spend.locator("input").first(), code);
    await click(spend.locator("button[type=submit]"));
    await page.locator("[data-gift-found] input").waitFor({ timeout: 10000 });
    await wait(900);
    await type(page.locator("[data-gift-found] input"), "20");
    await click(page.locator("[data-gift-found] .btn-primary"));
    await wait(2400);
    await page.goto(`${B}/${site}/gift-cards`, { waitUntil: "load" });
    await wait(1200);
    await scroll(400, 6);
    const bal = page.locator("[data-gift-balance]");
    await type(bal.locator("input"), code);
    await click(bal.locator("button[type=submit]"));
    await wait(2800);
  },
};

const browser = await chromium.launch();
try {
  for (const lang of LANGS) {
    console.log(`▸ ${lang}`);
    const { B, server } = await boot();
    try {
      const admin = await browser.newContext();
      const api = admin.request;
      const j = async (r) => { try { return await r.json(); } catch { return null; } };
      await api.post(`${B}/api/setup`, { data: { siteName: "Studio Nova", password: PASSWORD, setupToken: SETUP_TOKEN } });
      await api.post(`${B}/api/admin/login`, { data: { password: PASSWORD } });
      const site = lang === "fa" ? "fa" : "en";
      const s0 = (await j(await api.get(`${B}/api/admin/settings`)))?.settings ?? {};
      await api.post(`${B}/api/admin/settings`, { data: { settings: { ...s0, locales: ["en", "fa"] } } });

      if (!ONLY.length || ONLY.includes("templates")) await record(browser, B, lang, "templates", (h) => FLOWS.templates(h, { B, site }));
      // The later flows start from a site made from a template.
      const tpl = (await j(await api.get(`${B}/api/admin/site-templates`)))?.templates?.[0]?.id;
      const pending = (await j(await api.get(`${B}/api/admin/site-templates`)))?.pending;
      if (!pending && !(await j(await api.get(`${B}/api/admin/pages`)))?.pages?.some((p) => p.slug === "services")) {
        await api.post(`${B}/api/admin/site-templates`, { data: { action: "install", id: tpl } });
        await api.post(`${B}/api/admin/site-templates`, { data: { action: "publish" } });
      }
      const homeId = (await j(await api.get(`${B}/api/admin/pages`)))?.pages?.find((p) => p.slug === "" && !p.trashed)?.id;
      if (!ONLY.length || ONLY.includes("edit")) await record(browser, B, lang, "edit", (h) => FLOWS.edit(h, { B, homeId }));

      // Appointments, a completed visit and its review (written by a made-up customer).
      const cfg = (await j(await api.post(`${B}/api/admin/booking`, { data: { enabled: true, slotMinutes: 60, timeZone: "America/Toronto", days: allDays, maxAdvanceDays: 30, minNoticeMinutes: 0, askReview: true, giftCards: true, depositCurrency: "cad" } })))?.config;
      const bk = (await (await fetch(`${B}/api/booking`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ date: inDays(2), time: "11:00", name: lang === "fa" ? "سارا کمالی" : "Sara Kamali", email: "sara@example.com", locale: site }) })).json()).booking;
      await api.patch(`${B}/api/admin/booking`, { data: { id: bk.id, status: "completed" } });
      const link = (await j(await api.get(`${B}/api/admin/reviews?link=${bk.id}`)))?.url ?? "";
      await fetch(`${B}/api/reviews`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bookingId: bk.id, t: link.split("t=")[1], rating: 5, consent: true, locale: site, name: lang === "fa" ? "سارا ک." : "Sara K.", text: lang === "fa" ? "خیلی با دقت و آرام کار کردند. فضای تمیز و دلنشینی بود." : "Careful, calm work and a spotless studio. I will be back." }) });
      const mk = async (slug, title, blocks) => {
        const p = (await j(await api.post(`${B}/api/admin/pages`, { data: { slug, title } })))?.page;
        await api.put(`${B}/api/admin/pages/${p.id}`, { data: { intent: "publish", title: { en: title, fr: "", fa: title }, blocks } });
      };
      await mk("reviews", "Reviews", [
        { id: "rh", type: "header", data: { eyebrow: { en: "", fr: "" }, title: { en: "What clients say", fr: "", fa: "نظر مشتریان" }, subtitle: { en: "", fr: "" }, align: "center" } },
        { id: "rt", type: "testimonials", data: { title: { en: "Verified visits", fr: "", fa: "مراجعه‌های تأییدشده" }, source: "reviews", count: "4", minRating: "1", items: [] } },
      ]);
      await mk("gift-cards", "Gift cards", [
        { id: "gc", type: "giftCard", data: { title: { en: "Give a visit", fr: "", fa: "یک نوبت هدیه بدهید" }, subtitle: { en: "A gift card for any of our services, sent by email.", fr: "", fa: "کارت هدیه برای همه‌ی خدمات، با ایمیل." }, amounts: "25, 50, 100", custom: true, min: "10", max: "300", currency: "cad", note: { en: "", fr: "" }, balance: true } },
      ]);
      void cfg;
      if (!ONLY.length || ONLY.includes("reviews")) await record(browser, B, lang, "reviews", (h) => FLOWS.reviews(h, { B, site }));
      if (!ONLY.length || ONLY.includes("gift-cards")) await record(browser, B, lang, "gift-cards", (h) => FLOWS["gift-cards"](h, { B, site }));
      await admin.close();
    } finally { server.kill(); }
  }
} finally { await browser.close(); }
