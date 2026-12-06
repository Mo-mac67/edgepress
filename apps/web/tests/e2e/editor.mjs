/**
 * Browser tests of the page editor (Playwright, Chromium), at 1440, 768 and 390 px, with the admin in English
 * and in Persian, and Persian site content. What must hold:
 *   - select a block on the canvas or in Structure, edit it, move it, delete it and undo, cancel an edit with Esc;
 *   - edits are a working copy: the live page changes only with Publish;
 *   - a draft page goes live with Publish; a change made elsewhere is never overwritten silently;
 *   - styles, devices and the columns block work on the canvas.
 *
 *   node tests/e2e/editor.mjs                    boots its own server (production build when CI is set)
 *   EP_E2E_URL=http://localhost:3700 node …      uses a running server with a fresh data folder
 */
import { spawn, execSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const PASSWORD = "e2e-password-123";
const SETUP_TOKEN = "e2e-setup-token-not-for-production-1234567";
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

let server;
async function boot() {
  if (B) return;
  const appDir = join(import.meta.dirname, "..", "..");
  const port = Number(process.env.EP_E2E_PORT || 3800 + (process.pid % 100));
  B = `http://localhost:${port}`;
  const env = { ...process.env, EDGEPRESS_STORAGE: "fs", DATA_DIR: mkdtempSync(join(tmpdir(), "ep-e2e-")), ADMIN_SECRET: "e2e-secret-not-for-production-1234567890", SETUP_TOKEN, EDGEPRESS_INSECURE_HTTP: "1", NEXT_TELEMETRY_DISABLED: "1" };
  const prod = !!process.env.CI || process.argv.includes("--prod");
  if (prod && !process.argv.includes("--no-build")) execSync("npm run build", { cwd: appDir, env, stdio: "inherit" });
  server = spawn(process.execPath, [join(appDir, "node_modules", "next", "dist", "bin", "next"), prod ? "start" : "dev", ...(prod ? [] : ["--webpack"]), "-p", String(port)], { cwd: appDir, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  server.stdout.on("data", (d) => (log += d));
  server.stderr.on("data", (d) => (log += d));
  server.log = () => log;
  const ok = await until(async () => (await fetch(`${B}/api/setup`)).ok, 180000, 1000);
  if (!ok) throw new Error("server did not start\n" + log.slice(-3000));
}

const browser = await (async () => { await boot(); return chromium.launch(); })();
const admin = await browser.newContext({ viewport: { width: 1440, height: 900 } });
// The first-visit tour is offered once; these tests are not about it.
await admin.addInitScript(() => { try { localStorage.setItem("ep3-tour-offered", "1"); } catch { /* */ } });
const api = admin.request;
const j = async (r) => { try { return await r.json(); } catch { return null; } };

async function setup() {
  await api.post(`${B}/api/setup`, { data: { siteName: "E2E", password: PASSWORD, setupToken: SETUP_TOKEN } });
  const r = await api.post(`${B}/api/admin/login`, { data: { password: PASSWORD } });
  if (r.status() !== 200) throw new Error("login failed " + r.status());
  // Persian content next to English.
  const s = (await j(await api.get(`${B}/api/admin/settings`))).settings;
  await api.post(`${B}/api/admin/settings`, { data: { settings: { ...s, locales: ["en", "fa"] } } });
}
async function makePage(slug, { publish = true, blocks } = {}) {
  const created = await j(await api.post(`${B}/api/admin/pages`, { data: { slug, title: slug } }));
  const id = created.page.id;
  const b = blocks ?? [
    { id: `h${slug.replace(/\W/g, "")}`, type: "header", data: { eyebrow: { en: "", fr: "" }, title: { en: "Original title", fr: "", fa: "عنوان اصلی" }, subtitle: { en: "Sub", fr: "" }, align: "center" } },
    { id: `t${slug.replace(/\W/g, "")}`, type: "richtext", data: { html: { en: "<p>Body text</p>", fr: "", fa: "<p>متن</p>" } } },
  ];
  await api.put(`${B}/api/admin/pages/${id}`, { data: { intent: publish ? "publish" : "draft", blocks: b, title: { en: slug, fr: "" } } });
  return id;
}
const live = async (path) => (await fetch(`${B}${path}`)).text();
const canvasFrame = (page) => page.frames().find((f) => f.url().includes("/admin/canvas/") && !f.isDetached());
const visibleCanvas = async (page) => (await (await page.locator("iframe.ed-frame[aria-hidden='false']").elementHandle())?.contentFrame()) ?? canvasFrame(page);
/** The visible canvas frame once it has rendered, made its text editable and stopped loading (dev servers
 *  reload it once). `want` narrows it (e.g. to a language). */
async function settledCanvas(page, want = () => true) {
  let last = "";
  let stableSince = 0;
  return until(async () => {
    const frame = await visibleCanvas(page);
    const ok = frame && want(frame) && (await frame.locator("[contenteditable='true'], [data-ep-canvas]").count()) > 0;
    const ready = ok ? frame.url() + (await frame.evaluate(() => performance.timeOrigin)) : "";
    if (!ready) { last = ""; return null; }
    if (ready !== last) { last = ready; stableSince = Date.now(); return null; }
    return Date.now() - stableSince > 1500 ? frame : null;
  }, 120000, 300);
}
async function openEditor(page, id, lang = "en") {
  await page.goto(`${B}/${lang}/admin/pages/${id}`, { waitUntil: "domcontentloaded", timeout: 120000 });
  return settledCanvas(page);
}
const staged = async (id) => (await j(await api.get(`${B}/api/admin/pages`))).pages.find((p) => p.id === id);

try {
  await setup();

  // ── 1440 px, English admin ──────────────────────────────
  console.log("▸ editor at 1440 px (English)");
  const idA = await makePage("e2e-a");
  const page = await admin.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let canvas = await openEditor(page, idA);
  check("editor opens with the canvas showing the page", !!canvas && (await canvas.locator("[data-ep-block-id]").count()) === 2);
  check("status says Live", (await page.locator(".ed-status").innerText()).includes("Live"));

  canvas = await visibleCanvas(page);
  await canvas.locator(`[data-ep-block-id] [data-ep-f="title"]`).first().click();
  check("clicking a block on the canvas selects it in Structure", await until(async () => (await page.locator(".ed-layer.is-selected").count()) === 1));
  check("…and opens its properties", await until(async () => (await page.locator(".ed-right .ed-panel-head h2").innerText()).includes("Section header")));

  // Edit in place, keep with Enter.
  canvas = await visibleCanvas(page);
  const title = canvas.locator(`[data-ep-f="title"]`).first();
  await title.click();
  await page.keyboard.press("Control+A");
  await page.keyboard.type("Edited title");
  await page.keyboard.press("Enter");
  check("the edit is saved as a working copy", await until(async () => (await staged(idA))?.staged?.blocks?.[0]?.data?.title?.en === "Edited title"));
  check("visitors still see the live page", (await live("/en/e2e-a")).includes("Original title") && !(await live("/en/e2e-a")).includes("Edited title"));
  check("status shows unpublished changes", await until(async () => (await page.locator(".ed-status").innerText()).includes("unpublished")));

  // Escape puts the original text back and saves nothing.
  canvas = await visibleCanvas(page);
  await canvas.locator(`[data-ep-f="title"]`).first().click();
  await page.keyboard.type(" XYZ");
  await page.keyboard.press("Escape");
  check("Esc restores the text on the canvas", !(await canvas.locator(`[data-ep-f="title"]`).first().innerText()).includes("XYZ"));
  await wait(2500);
  check("Esc saves nothing", !JSON.stringify((await staged(idA)).staged ?? {}).includes("XYZ"));

  // Move with the canvas toolbar, then delete with the keyboard and undo.
  canvas = await visibleCanvas(page);
  await canvas.locator("[data-ep-block-id]").nth(1).click({ position: { x: 10, y: 10 } });
  await canvas.locator(".ep-tb button[aria-label='Move up']").click();
  check("Move up reorders the structure", await until(async () => (await page.locator(".ed-layer-text b").first().innerText()) === "Text"));
  check("…and the canvas", await until(async () => (await (await visibleCanvas(page)).locator("[data-ep-block-id]").first().getAttribute("data-ep-type")) === "richtext", 20000));
  canvas = await visibleCanvas(page);
  await canvas.locator("[data-ep-block-id]").first().click({ position: { x: 10, y: 10 } });
  await canvas.locator("body").press("Delete");
  check("Delete removes the selected block", await until(async () => (await page.locator(".ed-layer").count()) === 1));
  await page.locator("button[aria-label='Undo']").click();
  check("Undo brings it back", await until(async () => (await page.locator(".ed-layer").count()) === 2));

  // Style: dark background on the header, shown on the canvas at once.
  await page.locator(".ed-layer-main", { hasText: "Section header" }).click();
  await page.locator(".ed-tabs-inline button", { hasText: "Style" }).click();
  await page.locator(".ed-swatches button[title='Dark']").click();
  canvas = await visibleCanvas(page);
  const bg = await until(async () => {
    const v = await canvas.locator("[data-ep-type='header']").evaluate((el) => getComputedStyle(el).backgroundColor);
    return v === "rgb(17, 19, 24)" ? v : null;
  });
  check("a style change shows on the canvas immediately", bg === "rgb(17, 19, 24)", String(bg));
  // A theme colour as background (it once disappeared: the colour variable referred to itself).
  await page.locator(".ed-swatches button[title='Muted']").click();
  const muted = await until(async () => {
    const v = await (await visibleCanvas(page)).locator("[data-ep-type='header']").evaluate((el) => getComputedStyle(el).backgroundColor);
    return v !== "rgb(17, 19, 24)" && v !== "rgba(0, 0, 0, 0)" ? v : null;
  });
  check("a theme colour background shows too", !!muted, String(muted));
  await page.locator(".ed-swatches button[title='Dark']").click();

  // Devices.
  await page.locator(".ed-devices button[title^='Mobile']").click();
  check("mobile preview is 390 px wide", await until(async () => Number(await page.locator("iframe.ed-frame[aria-hidden='false']").evaluate((f) => f.getBoundingClientRect().width / (f.getBoundingClientRect().width / f.offsetWidth))) === 390));
  await page.locator(".ed-devices button[title^='Tablet']").click();
  check("tablet preview is 768 px wide", await until(async () => (await page.locator("iframe.ed-frame[aria-hidden='false']").evaluate((f) => f.offsetWidth)) === 768));
  await page.locator(".ed-devices button[title^='Desktop']").click();

  // 4.0 per-device picture height: only offered for blocks with pictures; set for phones, shown on the phone canvas.
  check("blocks without pictures do not offer a picture height", (await page.getByRole("radiogroup", { name: "Picture height" }).count()) === 0);
  await page.locator(".ed-layers .ed-add").click();
  await page.locator(".ed-picker-item", { hasText: "Image + text" }).first().click();
  await until(async () => (await page.locator(".ed-layer").count()) === 3);
  await page.locator(".ed-layer-main", { hasText: "Image + text" }).click();
  await page.locator(".ed-tabs-inline button", { hasText: "Style" }).click();
  await page.locator(".ed-devices button[title^='Mobile']").click();
  await page.getByRole("radiogroup", { name: "Picture height" }).getByRole("radio", { name: "S", exact: true }).click();
  // S is 12rem.
  const pictureVsS = async () => (await visibleCanvas(page)).locator("[data-ep-type='imageText'] [data-ep-media]").evaluate((el) => [Math.round(el.getBoundingClientRect().height), Math.round(parseFloat(getComputedStyle(document.documentElement).fontSize) * 12)], undefined, { timeout: 2000 });
  const phonePic = await until(async () => { const [h, sz] = await pictureVsS(); return h === sz ? h : null; }, 20000);
  check("picture height set for mobile shows on the phone canvas", !!phonePic, JSON.stringify(await pictureVsS().catch((e) => String(e))));
  check("…marked as a mobile change", await page.getByText("Changed for mobile · reset").first().isVisible());
  await page.locator(".ed-devices button[title^='Desktop']").click();
  check("…and leaves the desktop picture as it was", await until(async () => { const [h, sz] = await pictureVsS(); return h > sz; }, 20000));

  // Columns block.
  await page.locator(".ed-layers .ed-add").click();
  await page.locator(".ed-picker-item", { hasText: "Columns" }).click();
  check("a columns block shows its columns in Structure", await until(async () => (await page.locator(".ed-layers-col").count()) === 2));
  check("…and on the canvas", await until(async () => (await (await visibleCanvas(page)).locator("[data-ep-col]").count()) === 2, 20000));

  // Publish.
  await until(async () => !(await page.locator(".ed-save").innerText()).includes("Editing"), 10000);
  await page.locator(".ed-bar-end .btn-primary").click();
  check("Publish puts the working copy live", await until(async () => (await live("/en/e2e-a")).includes("Edited title")));
  check("…with its styles and columns", await until(async () => { const h = await live("/en/e2e-a"); return h.includes("data-ep-cols") && h.includes("#111318"); }));
  check("status is Live again", await until(async () => (await page.locator(".ed-status").innerText()).trim() === "Live"));

  // Someone else saves while this editor is open: nothing is overwritten.
  const rev = (await staged(idA)).rev;
  await api.put(`${B}/api/admin/pages/${idA}`, { data: { intent: "draft", base: rev, title: { en: "Changed elsewhere", fr: "" } } });
  canvas = await visibleCanvas(page);
  await canvas.locator(`[data-ep-f="title"]`).first().click();
  await page.keyboard.type("!");
  await page.keyboard.press("Enter");
  check("a change made elsewhere is detected", await until(async () => (await page.getByText("Someone else changed this page").count()) > 0));
  check("…and not overwritten", (await staged(idA)).staged?.title?.en === "Changed elsewhere");
  await page.getByRole("button", { name: "Load their version" }).click();
  check("loading their version shows it", await until(async () => (await page.locator(".ed-title b").innerText()).includes("Changed elsewhere")));

  // A draft page goes live with Publish.
  const idB = await makePage("e2e-draft", { publish: false });
  canvas = await openEditor(page, idB);
  check("a draft page shows as Draft", (await page.locator(".ed-status").innerText()).includes("Draft"));
  check("…and is not public", (await fetch(`${B}/en/e2e-draft`)).status === 404);
  await page.locator(".ed-bar-end .btn-primary").click();
  check("Publish makes a draft page public", await until(async () => (await fetch(`${B}/en/e2e-draft`)).status === 200));
  check("no script errors in the editor", errors.length === 0, errors.slice(0, 3).join(" | "));
  await page.close();

  // ── Appearance: a design draft, previewed on a real page, live only after Publish design ──
  console.log("▸ appearance (design draft)");
  const ap = await admin.newPage();
  await ap.goto(`${B}/en/admin`, { waitUntil: "domcontentloaded", timeout: 120000 });
  // Click until the panel opens (the admin may still be loading its scripts).
  await until(async () => {
    await ap.locator('[data-tour="tab-appearance"]:visible').first().click();
    return (await ap.getByRole("button", { name: /Publish design/ }).count()) > 0;
  }, 60000, 1500);
  const cssBefore = await live("/theme.css");
  const presets = ap.locator("section:has(h3:has-text('Theme gallery')) button[aria-pressed]");
  await until(async () => (await presets.count()) > 1, 30000);
  const target = (await presets.count()) > 1 ? presets.nth((await presets.nth(0).getAttribute("aria-pressed")) === "true" ? 1 : 0) : presets.first();
  await target.click();
  check("a design change is kept as a draft", await until(async () => (await ap.getByText("Draft: visitors still see").count()) > 0));
  check("…visitors keep the current design", (await live("/theme.css")) === cssBefore);
  check("…and the preview shows a real page with the draft", await until(async () => {
    const f = ap.frames().find((x) => x.url().includes("design=draft"));
    return !!f && (await f.locator("[data-ep-canvas]").count()) > 0;
  }, 30000));
  await ap.getByRole("button", { name: /Publish design/ }).click();
  check("Publish design puts it live", await until(async () => (await live("/theme.css")) !== cssBefore));
  check("…and it can be undone", await until(async () => (await ap.getByRole("button", { name: /Undo last publish/ }).count()) > 0));
  await ap.close();

  // ── 768 px and 390 px, Persian admin and Persian content ──
  for (const width of [768, 390]) {
    console.log(`▸ editor at ${width} px (Persian admin, Persian content)`);
    const ctx = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 1024 }, storageState: await admin.storageState() });
    await ctx.addInitScript(() => { try { localStorage.setItem("ep-admin-lang", "fa"); } catch { /* */ } });
    const p = await ctx.newPage();
    const id = await makePage(`e2e-${width}`);
    let c = await openEditor(p, id, "en");
    check(`${width}: the editor shows one pane at a time with tabs`, await p.locator(".ed-tabs").isVisible() && !(await p.locator(".ed-left").isVisible()));
    check(`${width}: the admin is in Persian`, await until(async () => (await p.locator(".ed-tabs").innerText()).includes("بوم")));
    // Persian content: the language switch is there at both widths (4.1: it was hidden on phones).
    const switched = await p.locator(".ed-bar-mid .ed-seg button", { hasText: "FA" }).isVisible();
    check(`${width}: the content language can be switched`, switched);
    if (switched) await p.locator(".ed-bar-mid .ed-seg button", { hasText: "FA" }).click();
    c = await settledCanvas(p, (f) => !switched || f.url().includes("/fa/"));
    const fa = c.url().includes("/fa/");
    const t = c.locator(`[data-ep-f="title"]`).first();
    await t.click();
    await p.keyboard.press("Control+A");
    await p.keyboard.type(fa ? "عنوان تازه" : "New title");
    await p.keyboard.press("Enter");
    check(`${width}: editing on the canvas works`, await until(async () => JSON.stringify((await staged(id)).staged ?? {}).includes(fa ? "عنوان تازه" : "New title")));
    await p.locator(".ed-tabs button").nth(2).click();
    check(`${width}: Properties opens for the selected block`, await until(async () => p.locator(".ed-right .ed-tabs-inline").isVisible()));
    await p.locator(".ed-tabs button").nth(0).click();
    check(`${width}: Structure lists the blocks`, await until(async () => (await p.locator(".ed-layer").count()) === 2));
    await p.locator(".ed-bar-end .btn-primary").click();
    check(`${width}: Publish puts it live`, await until(async () => (await live(`/${fa ? "fa" : "en"}/e2e-${width}`)).includes(fa ? "عنوان تازه" : "New title")));
    await ctx.close();
  }
} catch (e) {
  failed++;
  console.error(e);
} finally {
  await browser.close();
  if (server) { if (failed && process.env.CI) console.log(server.log().slice(-3000)); server.kill("SIGTERM"); }
}
console.log(`\n${passed} passed, ${failed} failed`);
if (fails.length) console.log("Failed:\n  " + fails.join("\n  "));
process.exit(failed ? 1 : 0);
