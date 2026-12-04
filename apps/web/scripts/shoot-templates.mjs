#!/usr/bin/env node
// Screenshots of the built-in site templates (src/lib/site-templates.ts), from their admin preview:
//   node scripts/shoot-templates.mjs                 the gallery pictures: public/site-templates/<id>/preview.jpg
//   node scripts/shoot-templates.mjs --check [dir]   also every page of every template, full length, at 1440 and
//                                                    390 px, into dir (default: a temporary folder) for review
// Needs a production build (npm run build). Starts its own server on a temporary, empty site.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");

const APP = join(import.meta.dirname, "..");
const CHECK = process.argv.includes("--check");
const OUT = process.argv.find((a, i) => i > 1 && !a.startsWith("--")) ?? mkdtempSync(join(tmpdir(), "ep-templates-"));
const PORT = 3797, B = `http://localhost:${PORT}`;
const PASSWORD = "templates-password-123", SETUP_TOKEN = "templates-setup-token-not-for-production-1";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const env = { ...process.env, EDGEPRESS_STORAGE: "fs", EDGEPRESS_MEDIA: "fs", DATA_DIR: mkdtempSync(join(tmpdir(), "ep-tpl-")), ADMIN_SECRET: "templates-secret-not-for-production-123456", SETUP_TOKEN, EDGEPRESS_INSECURE_HTTP: "1", NEXT_TELEMETRY_DISABLED: "1" };
const server = spawn(process.execPath, [join(APP, "node_modules", "next", "dist", "bin", "next"), "start", "-p", String(PORT)], { cwd: APP, env, stdio: "ignore" });
try {
  for (let i = 0; i < 120; i++) { if (await fetch(`${B}/api/setup`).then((r) => r.ok, () => false)) break; await wait(500); }
  const browser = await chromium.launch();
  const setup = await browser.newContext();
  await setup.request.post(`${B}/api/setup`, { data: { siteName: "Your Business", password: PASSWORD, setupToken: SETUP_TOKEN } });
  await setup.close();
  const list = async (ctx) => (await (await ctx.request.get(`${B}/api/admin/site-templates`)).json()).templates;

  // Gallery pictures: the top of the home page at 1280×800, saved at half size.
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 0.5, reducedMotion: "reduce" });
  await ctx.request.post(`${B}/api/admin/login`, { data: { password: PASSWORD } });
  const templates = await list(ctx);
  const page = await ctx.newPage();
  for (const t of templates) {
    await page.goto(`${B}/en/admin/template-preview/${t.id}`, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    await wait(300);
    await page.screenshot({ path: join(APP, "public", "site-templates", t.id, "preview.jpg"), type: "jpeg", quality: 82 });
    console.log(`  ✓ ${t.id}/preview.jpg`);
  }
  await ctx.close();

  if (CHECK) {
    for (const [label, width] of [["desktop", 1440], ["phone", 390]]) {
      const c = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
      await c.request.post(`${B}/api/admin/login`, { data: { password: PASSWORD } });
      const p = await c.newPage();
      const errors = [];
      p.on("pageerror", (e) => errors.push(e.message));
      for (const t of templates) {
        mkdirSync(join(OUT, t.id), { recursive: true });
        for (const pg of t.pages) {
          await p.goto(`${B}/en/admin/template-preview/${t.id}${pg.slug ? `?p=${pg.slug}` : ""}`, { waitUntil: "networkidle" });
          await p.evaluate(() => document.fonts.ready);
          await p.screenshot({ path: join(OUT, t.id, `${pg.slug || "home"}-${label}.png`), fullPage: true });
        }
      }
      if (errors.length) console.log(`  ! page errors (${label}): ${[...new Set(errors)].join(" | ")}`);
      await c.close();
    }
    console.log(`full pages: ${OUT}`);
  }
  await browser.close();
} finally {
  server.kill();
}
