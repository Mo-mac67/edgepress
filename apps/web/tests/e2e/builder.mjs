#!/usr/bin/env node
/**
 * 4.0 site-builder features in a real browser (Chromium): New page (blank, copy of a page, ready layout), the
 * section library (save a section, insert it, copy from another page, drag onto the page), synced sections,
 * code snippets, and the rest of 4.0 as it lands. English admin at 1440 px, plus phone checks where it matters.
 *
 *   node tests/e2e/builder.mjs            # next dev
 *   node tests/e2e/builder.mjs --prod     # production build (CI); add --no-build to reuse one
 *   EP_E2E_SHOTS=dir                      # also save screenshots
 */
import { execSync, spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");

const APP = join(import.meta.dirname, "..", "..");
const PASSWORD = "e2e-password-123";
const SETUP_TOKEN = "e2e-setup-token-not-for-production-1234567";
const SHOTS = process.env.EP_E2E_SHOTS || "";
let B = "";
let passed = 0, failed = 0;
const fails = [];
function check(name, ok, info = "") {
  if (ok) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; fails.push(name); console.log(`  ✗ ${name}${info ? ` — ${info}` : ""}`); }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000, step = 250) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch { /* retry */ } await wait(step); }
  return last;
}

let server;
async function boot() {
  const port = Number(process.env.EP_E2E_PORT || 3800 + (process.pid % 90));
  B = `http://localhost:${port}`;
  const env = { ...process.env, EDGEPRESS_STORAGE: "fs", EDGEPRESS_MEDIA: "fs", DATA_DIR: mkdtempSync(join(tmpdir(), "ep-e2e40-")), ADMIN_SECRET: "e2e-secret-not-for-production-1234567890", SETUP_TOKEN, EDGEPRESS_INSECURE_HTTP: "1", NEXT_TELEMETRY_DISABLED: "1", EDGEPRESS_E2E_FAULTS: "1" };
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

await boot();
const browser = await chromium.launch();
const admin = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await admin.addInitScript(() => { try { localStorage.setItem("ep3-tour-offered", "1"); } catch { /* */ } });
const api = admin.request;
const j = async (r) => { try { return await r.json(); } catch { return null; } };
const pagesNow = async () => (await j(await api.get(`${B}/api/admin/pages`))).pages.filter((p) => !p.trashed);
const errors = [];

try {
  await api.post(`${B}/api/setup`, { data: { siteName: "Builder 4.0", password: PASSWORD, setupToken: SETUP_TOKEN } });
  check("owner signs in", (await api.post(`${B}/api/admin/login`, { data: { password: PASSWORD } })).status() === 200);
  const page = await admin.newPage();
  page.on("pageerror", (e) => errors.push(e.message));

  // ── A1 New page ─────────────────────────────────────────
  console.log("▸ New page: blank, copy of a page, ready layout");
  const about = (await pagesNow()).find((p) => p.slug === "about");
  const openDialog = async () => {
    await page.goto(`${B}/en/admin?tab=pages`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "New page" }).first().click();
    await page.getByRole("dialog").getByText("Start from").waitFor({ timeout: 30000 });
    return page.getByRole("dialog");
  };
  let d = await openDialog();
  check("the dialog offers three starts", (await d.getByRole("radio").count()) >= 3 && await d.getByText("A copy of a page").isVisible() && await d.getByText("A ready layout").isVisible());
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "new-page-dialog.png") });
  await d.getByLabel("Page title").fill("Blank test");
  await d.getByRole("button", { name: "Create page" }).click();
  await page.waitForURL(/\/admin\/pages\/[^/?]+/, { timeout: 30000 });
  let made = (await pagesNow()).find((p) => p.slug === "blank-test");
  check("a blank page opens in the editor as a draft", !!made && made.status === "draft" && made.blocks.length === 0);

  d = await openDialog();
  await d.getByText("A copy of a page").click();
  await d.getByRole("option").filter({ hasText: "/about" }).click();
  check("choosing a page suggests a title", /\(copy\)/.test(await d.getByLabel("Page title").inputValue()));
  await d.getByLabel("Page title").fill("Our story");
  await d.getByRole("button", { name: "Create page" }).click();
  await page.waitForURL(/\/admin\/pages\/[^/?]+/, { timeout: 30000 });
  made = (await pagesNow()).find((p) => p.slug === "our-story");
  const sameShape = !!made && JSON.stringify(made.blocks.map((b) => [b.type, b.data])) === JSON.stringify(about.blocks.map((b) => [b.type, b.data]));
  check("a copy has the page's blocks, with blocks of its own (new ids)", sameShape && made.blocks.every((b, i) => b.id !== about.blocks[i].id) && made.status === "draft", made ? made.blocks.map((b) => b.type).join(",") : "none");

  d = await openDialog();
  await d.getByText("A ready layout").click();
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "new-page-layouts.png") });
  await d.getByText("Book online", { exact: true }).click();
  check("a layout suggests its name as the title", (await d.getByLabel("Page title").inputValue()) === "Book online");
  await d.getByRole("button", { name: "Create page" }).click();
  await page.waitForURL(/\/admin\/pages\/[^/?]+/, { timeout: 30000 });
  made = (await pagesNow()).find((p) => p.slug === "book-online");
  check("a layout page has its blocks (with the live booking form)", !!made && made.blocks.map((b) => b.type).join(",") === "header,booking,iconList");
  const layoutCanvas = page.locator('iframe.ed-frame:not([aria-hidden="true"])').contentFrame();
  check("the layout page renders in the editor", !!(await until(async () => /Book your appointment/.test(await layoutCanvas.locator("body").innerText()), 30000)));

  d = await openDialog();
  await d.getByLabel("Page title").fill("About");
  await d.getByRole("button", { name: "Create page" }).click();
  check("an address in use is refused with a clear message", await until(() => d.getByText("A page already uses this address").isVisible(), 10000));
  await d.getByRole("button", { name: "Cancel" }).click();

  // ── A2/A3 Section library, drag and drop, synced sections ─────────
  console.log("▸ Section library: save, insert a copy, drag onto the page, synced sections");
  const sectionsNow = async () => (await j(await api.get(`${B}/api/admin/sections`))).sections;
  const pageNow = async (id) => (await pagesNow()).find((p) => p.id === id);
  const working = (p) => p.staged?.blocks ?? p.blocks;
  const story = (await pagesNow()).find((p) => p.slug === "our-story");
  const frameEl = () => page.locator('iframe.ed-frame:not([aria-hidden="true"])');
  const canvasOf = () => frameEl().contentFrame();
  /** Waits until the editor's autosave has stored the page (the bar says so) and the canvas shows it. */
  const settled = async () => { await until(async () => /Draft saved|Up to date|unpublished changes/i.test(await page.locator(".ed-save").innerText()) && !/Editing|Saving/i.test(await page.locator(".ed-save").innerText()), 20000); await wait(1200); };
  const openEditor = async (id) => {
    await page.goto(`${B}/en/admin/pages/${id}`, { waitUntil: "domcontentloaded" });
    await canvasOf().locator("[data-ep-block-id]").first().waitFor({ timeout: 30000 });
    await wait(500);
  };
  await openEditor(about.id);
  const firstId = about.blocks[0].id;
  await canvasOf().locator(`[data-ep-block-id="${firstId}"]`).click({ position: { x: 40, y: 40 } });
  await page.waitForTimeout(400);
  await canvasOf().getByRole("toolbar").getByRole("button", { name: "Save as a section" }).click();
  let dlg = page.getByRole("dialog");
  await dlg.getByLabel("Name").fill("Intro band");
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "section-save.png") });
  await dlg.getByRole("button", { name: "Save section" }).click();
  check("a block is saved as a section (kept as it is on the page)", await until(async () => (await sectionsNow()).some((x) => x.name === "Intro band"), 10000) && working(await pageNow(about.id)).some((b) => b.id === firstId));
  const intro = (await sectionsNow()).find((x) => x.name === "Intro band");
  check("the section is a copy with ids of its own", !!intro && intro.blocks.length === 1 && intro.blocks[0].type === about.blocks[0].type && intro.blocks[0].id !== firstId);

  // Add panel → My sections: thumbnail, insert a copy by click
  await page.getByRole("tab", { name: "Add" }).click();
  await page.getByRole("tab", { name: "My sections" }).click();
  const card = page.locator(".ed-sec-card").filter({ hasText: "Intro band" });
  await card.waitFor({ timeout: 15000 });
  const thumb = card.locator("iframe");
  check("a section card shows a live thumbnail of the section", await until(async () => (await thumb.contentFrame().locator("[data-ep-preview]").count()) === 1 && (await thumb.contentFrame().locator("body").innerText()).trim().length > 0, 20000));
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "section-library.png") });
  const before = working(await pageNow(about.id)).length;
  await canvasOf().locator(`[data-ep-block-id="${about.blocks[about.blocks.length - 1].id}"]`).click({ position: { x: 30, y: 20 } });
  await card.getByRole("button", { name: "Intro band", exact: true }).click();
  await settled();
  let blocksNow = working(await pageNow(about.id));
  check("a click inserts a copy below the selected block", blocksNow.length === before + 1 && blocksNow[blocksNow.length - 1].type === intro.blocks[0].type && blocksNow[blocksNow.length - 1].id !== intro.blocks[0].id, blocksNow.map((b) => b.type).join(","));

  // Drag "Synced" onto the top of the page (a real drag in Chromium, into the canvas frame)
  await page.getByRole("radio", { name: "Synced" }).click();
  const box = await frameEl().boundingBox();
  const src = await card.locator(".ed-thumb").boundingBox();
  await page.mouse.move(src.x + src.width / 2, src.y + src.height / 2);
  await page.mouse.down();
  await page.mouse.move(src.x + src.width / 2 + 30, src.y + src.height / 2 + 10, { steps: 4 });
  await page.mouse.move(box.x + box.width / 2, box.y + 140, { steps: 12 });
  await wait(300);
  const lineShown = await canvasOf().locator(".ep-drop-line").count();
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "section-drag.png") });
  await page.mouse.up();
  await settled();
  blocksNow = working(await pageNow(about.id));
  const syncedBlock = blocksNow.find((b) => b.type === "synced");
  check("dragging onto the page shows where it goes, and drops it there (synced)", lineShown === 1 && !!syncedBlock && syncedBlock.data.ref === intro.id, `line ${lineShown}; ${blocksNow.map((b) => b.type).join(",")}`);
  check("the canvas shows the synced section with its name", await until(async () => (await canvasOf().locator(".ep-synced-tag").innerText()).includes("Intro band"), 15000));

  // Synced panel: edit once → working copy; publish with the page → live everywhere
  await canvasOf().locator(".ep-synced").first().click({ position: { x: 60, y: 60 } });
  const panel = page.locator(".ed-right");
  await panel.getByText("Changes here apply to every page that uses this section.").waitFor({ timeout: 15000 });
  await panel.getByLabel("Title", { exact: true }).fill("Shared intro title");
  check("editing a synced section saves its working copy", await until(async () => JSON.stringify((await sectionsNow()).find((x) => x.id === intro.id)?.draft ?? "").includes("Shared intro title"), 15000));
  check("the canvas shows the working copy, marked unpublished", await until(async () => (await canvasOf().locator(".ep-synced").first().innerText()).includes("Shared intro title"), 30000) && await canvasOf().locator('.ep-synced[data-ep-synced="draft"]').count() > 0);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "section-synced-panel.png") });
  const inPlace = canvasOf().locator('.ep-synced [data-ep-f="title"]').first();
  await inPlace.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" now");
  await page.keyboard.press("Enter");
  check("text of a synced section is edited in place on the canvas (it changes the section)", await until(async () => JSON.stringify((await sectionsNow()).find((x) => x.id === intro.id)?.draft ?? "").includes("Shared intro title now"), 15000));
  check("visitors do not see a section's working copy", !(await (await fetch(`${B}/en/about`)).text()).includes("Shared intro title"));

  // The same section on a second page, from its editor's Add dialog
  await openEditor(story.id);
  await page.getByRole("button", { name: "Add block" }).click();
  dlg = page.getByRole("dialog");
  await dlg.getByRole("tab", { name: "My sections" }).click();
  await dlg.getByRole("radio", { name: "Synced" }).click();
  await dlg.locator(".ed-sec-card").filter({ hasText: "Intro band" }).getByRole("button").first().click();
  await settled();
  check("a section goes onto a second page synced (Add dialog)", working(await pageNow(story.id)).some((b) => b.type === "synced" && b.data.ref === intro.id));
  check("the library knows both pages use it", await until(async () => (await sectionsNow()).find((x) => x.id === intro.id)?.usedOn.length === 2, 10000));

  // From other pages: a copy of one block of About
  await page.getByRole("tab", { name: "Add" }).click();
  await page.getByRole("tab", { name: "Other pages" }).click();
  await page.locator(".ed-ins select").selectOption({ label: "About (/about)" });
  const aboutCards = page.locator(".ed-ins .ed-sec-card");
  await aboutCards.first().waitFor({ timeout: 15000 });
  check("another page's synced section is listed by its name", (await aboutCards.first().innerText()).includes("Intro band"));
  const textCard = aboutCards.filter({ hasText: /Your story This is/ }).first();
  const n0 = working(await pageNow(story.id)).length;
  await textCard.getByRole("button").click();
  await settled();
  const afterCopy = working(await pageNow(story.id));
  const aboutText = working(await pageNow(about.id)).find((b) => b.type === "richtext");
  check("a block of another page is copied in (with its own id)", afterCopy.length === n0 + 1 && afterCopy.filter((b) => b.type === "richtext").length === 2 && !afterCopy.some((b) => b.id === aboutText.id));

  // Drag a block from Add into Structure (pointing at the Structure tab during the drag opens it)
  await page.getByRole("tab", { name: "Blocks", exact: true }).click();
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "section-blocks-tab.png") });
  const spacer = page.locator(".ed-ins .ed-picker-item").filter({ hasText: "Spacer" });
  await spacer.waitFor({ timeout: 10000 });
  const sp = await spacer.boundingBox();
  await page.mouse.move(sp.x + sp.width / 2, sp.y + sp.height / 2);
  await page.mouse.down();
  await page.mouse.move(sp.x + sp.width / 2 + 20, sp.y + sp.height / 2 + 6, { steps: 3 });
  const stab = await page.locator(".ed-left-tabs").getByRole("tab", { name: "Structure" }).boundingBox();
  await page.mouse.move(stab.x + stab.width / 2, stab.y + stab.height / 2, { steps: 8 });
  await page.mouse.move(stab.x + stab.width / 2 + 2, stab.y + stab.height / 2, { steps: 2 });
  await wait(400);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "section-drag-tab.png") });
  const row = page.locator(".ed-layer").first();
  const rb = await row.boundingBox();
  await page.mouse.move(rb.x + rb.width / 2, rb.y + 5, { steps: 8 });
  await page.mouse.move(rb.x + rb.width / 2 + 2, rb.y + 5, { steps: 2 });
  await wait(250);
  const hinted = await row.getAttribute("data-drop");
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "section-drag-structure.png") });
  await page.mouse.up();
  await settled();
  check("a block dragged into Structure goes where the line shows", hinted === "before" && working(await pageNow(story.id))[0].type === "spacer", `hint ${hinted}; ${working(await pageNow(story.id)).map((b) => b.type).join(",")}`);

  // Publish About with its section
  await openEditor(about.id);
  await page.getByRole("button", { name: /^Publish/ }).click();
  dlg = page.getByRole("dialog");
  check("publishing a page offers to publish its changed synced section", await until(() => dlg.getByText("Publish the synced sections too?").isVisible(), 10000));
  await dlg.getByRole("button", { name: "Publish page and sections" }).click();
  check("the section and the page go live together", await until(async () => (await (await fetch(`${B}/en/about`)).text()).includes("Shared intro title"), 20000) && !(await sectionsNow()).find((x) => x.id === intro.id)?.draft);
  check("search finds the text of a synced section on the page that uses it", await until(async () => JSON.stringify(await (await fetch(`${B}/api/search?q=${encodeURIComponent("Shared intro title")}&locale=en`)).json().catch(() => ({}))).includes("about"), 10000));

  // Detach on the second page
  await openEditor(story.id);
  await canvasOf().locator(".ep-synced").first().click({ position: { x: 60, y: 60 } });
  await panel.getByRole("tab", { name: "This page" }).click();
  await panel.getByRole("button", { name: /Detach/ }).click();
  await settled();
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "section-detached.png") });
  const detached = working(await pageNow(story.id));
  check("detach turns the synced section into blocks of the page", !detached.some((b) => b.type === "synced") && JSON.stringify(detached).includes("Shared intro title"), detached.map((b) => b.type).join(","));

  // Delete the section: About keeps it as blocks, visitors see no change
  await page.getByRole("tab", { name: "Add" }).click();
  await page.getByRole("tab", { name: "My sections" }).click();
  const delCard = page.locator(".ed-ins .ed-sec-card").filter({ hasText: "Intro band" });
  await delCard.hover();
  await delCard.getByRole("button", { name: /Delete/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete section" }).click();
  check("deleting a used section keeps it on its pages as blocks", await until(async () => !(await sectionsNow()).length, 10000) && !(await pageNow(about.id)).blocks.some((b) => b.type === "synced") && (await (await fetch(`${B}/en/about`)).text()).includes("Shared intro title"));

  // ── A4 Code snippets ─────────────────────────────────────
  console.log("▸ Code snippets: site-wide, head, chosen pages, on/off, never in the editor; Appearance code moved");
  await api.post(`${B}/api/admin/theme`, { data: { action: "code", customBodyHtml: "<script>window.__epLegacy = (window.__epLegacy || 0) + 1</script>" } });
  await page.goto(`${B}/en/admin?tab=code`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Add snippet" }).waitFor({ timeout: 30000 });
  check("Appearance's custom code is moved into a snippet", await until(() => page.getByText("Custom code (from Appearance)", { exact: true }).isVisible(), 15000));
  const addSnippet = async ({ name, type, code, place, scope, pageTitle }) => {
    await page.getByRole("button", { name: "Add snippet" }).click();
    const dl = page.getByRole("dialog");
    await dl.getByLabel("Name").fill(name);
    await dl.getByRole("radio", { name: type, exact: true }).click();
    await dl.getByLabel("Snippet code").fill(code);
    await dl.getByRole("radio", { name: place }).check();
    if (scope) await dl.getByRole("radio", { name: scope }).check();
    if (pageTitle) await dl.getByRole("listitem").filter({ hasText: pageTitle }).getByRole("checkbox").check();
    if (SHOTS && scope) await page.screenshot({ path: join(SHOTS, "code-snippet-editor.png") });
    await dl.getByRole("button", { name: "Save snippet" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Save and run" }).click();
    await page.getByText(name, { exact: true }).waitFor({ timeout: 15000 });
  };
  await addSnippet({ name: "Site script", type: "JavaScript", code: "document.documentElement.dataset.snip = 'site'; window.__epSite = (window.__epSite || 0) + 1;", place: "End of body" });
  await addSnippet({ name: "Head meta", type: "HTML", code: '<meta name="ep-check" content="yes">\n<script>window.__epHead = 1</script>', place: "Head" });
  await addSnippet({ name: "About only", type: "HTML", code: '<div id="ep-about-only">About only</div><script>document.documentElement.dataset.about = "1"</script>', place: "End of body", scope: "Only on chosen pages", pageTitle: "/about" });
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "code-snippets.png") });
  const all = (await j(await api.get(`${B}/api/admin/code-snippets`))).snippets;
  check("snippets are saved on, signed by the owner", all.length === 4 && all.every((x) => x.enabled && x.trusted), JSON.stringify(all.map((x) => [x.name, x.enabled, x.trusted])));

  const visitor = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const v = await visitor.newPage();
  v.on("pageerror", (e) => errors.push(`visitor: ${e.message}`));
  await v.goto(`${B}/en`, { waitUntil: "load" });
  const homeHtml = await (await fetch(`${B}/en`)).text();
  check("a site-wide snippet runs once on the public site", await until(async () => (await v.evaluate(() => [document.documentElement.dataset.snip, window.__epSite, window.__epLegacy])).join() === "site,1,1", 10000), String(await v.evaluate(() => [document.documentElement.dataset.snip, window.__epSite, window.__epLegacy])));
  check("a head snippet's meta tag is in <head>, its script runs", /<head>[\s\S]*<meta name="ep-check" content="yes"[\s\S]*<\/head>/.test(homeHtml) && await v.evaluate(() => window.__epHead === 1));
  check("a snippet for chosen pages does not run elsewhere", (await v.locator("#ep-about-only").count()) === 0 && !(await v.evaluate(() => document.documentElement.dataset.about)));
  await v.goto(`${B}/en/about`, { waitUntil: "load" });
  check("…and runs on its page", await until(async () => (await v.locator("#ep-about-only").count()) === 1 && (await v.evaluate(() => document.documentElement.dataset.about)) === "1", 10000));
  await v.goto(`${B}/en`, { waitUntil: "load" });
  await v.evaluate(() => { delete document.documentElement.dataset.about; });
  await v.locator('footer a[href$="/about"]').first().click();
  await v.waitForURL(/\/en\/about$/, { timeout: 15000 });
  check("…also after moving to it without a reload", await until(async () => (await v.locator("#ep-about-only").count()) === 1 && (await v.evaluate(() => document.documentElement.dataset.about)) === "1", 10000) && (await v.evaluate(() => window.__epSite)) === 1);
  await v.locator('footer a[href$="/privacy"], footer a[href$="/contact"]').first().click();
  check("…and is taken out when the visitor leaves the page", await until(async () => (await v.locator("#ep-about-only").count()) === 0, 10000));

  await openEditor(about.id);
  const inCanvas = await canvasOf().locator("html").evaluate(() => [document.documentElement.dataset.snip ?? "", !!document.head.querySelector('meta[name="ep-check"]'), !!document.getElementById("ep-about-only"), String(window.__epSite ?? "")].join("|"));
  check("snippets never run in the editor canvas", inCanvas === "|false|false|", inCanvas);

  await page.goto(`${B}/en/admin?tab=code`, { waitUntil: "domcontentloaded" });
  await page.getByRole("switch", { name: /Site script/ }).click();
  check("switching a snippet off stops it", await until(async () => { await v.goto(`${B}/en`, { waitUntil: "load" }); return !(await v.evaluate(() => document.documentElement.dataset.snip)); }, 15000));
  await visitor.close();
  check("team members cannot read or change code snippets", (await (await fetch(`${B}/api/admin/code-snippets`)).status) === 401);

  // ── B1 Error log ─────────────────────────────────────────
  console.log("▸ Error log: page and API errors with references, admin browser errors, owner-only");
  const failPage = await browser.newPage();
  const resp = await failPage.goto(`${B}/en/e2e-fail`, { waitUntil: "load" });
  const shownRef = await until(async () => (await failPage.locator("[data-error-ref]").innerText()).trim(), 10000);
  check("a failed page shows a reference", resp.status() === 500 && /\w{4,}/.test(shownRef || ""), `${resp.status()} ${shownRef}`);
  await failPage.close();
  check("an API error answers 500", (await (await fetch(`${B}/api/e2e/fail`)).status) === 500);
  await api.post(`${B}/api/admin/errors`, { data: { message: "e2e: admin browser error", stack: "at x (y.js:1:1)", path: "/en/admin?token=secret" } });
  const logged = await until(async () => { const l = (await j(await api.get(`${B}/api/admin/errors`))).errors; return l.length >= 3 ? l : null; }, 15000);
  check("the error log has the page error under the reference the visitor saw", !!logged?.find((e) => e.kind === "page" && e.ref === shownRef && e.path === "/en/e2e-fail"), JSON.stringify(logged?.map((e) => [e.kind, e.ref, e.path])));
  check("…the API error, with its address", !!logged?.find((e) => e.kind === "api" && e.path === "/api/e2e/fail" && /deliberate API failure/.test(e.message)));
  check("…and the admin browser error, without the query string", !!logged?.find((e) => e.kind === "browser" && e.path === "/en/admin"));
  await page.goto(`${B}/en/admin?tab=overview`, { waitUntil: "domcontentloaded" });
  check("Overview warns about recent errors", await until(() => page.getByText("errors in the last 24 hours").isVisible(), 20000));
  await page.getByRole("button", { name: "View errors" }).click();
  await page.getByPlaceholder("Reference or text").fill(shownRef);
  check("an error is found by its reference in Audit log → Errors", await until(async () => (await page.locator("#errors li").count()) === 1 && (await page.locator("#errors li").innerText()).includes("deliberate page failure"), 10000));
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "errors.png") });
  check("team members and visitors cannot read the error log", (await (await fetch(`${B}/api/admin/errors`)).status) === 401);

  // ── C4 Photos made web-sized before upload ───────────────
  console.log("▸ Media: large photos are resized and saved as WebP in the browser before upload");
  await page.goto(`${B}/en/admin?tab=media`, { waitUntil: "domcontentloaded" });
  const bigPhoto = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 3600; c.height = 2400;
    const x = c.getContext("2d");
    for (let i = 0; i < 3000; i++) { x.fillStyle = `hsl(${(i * 37) % 360},70%,${30 + (i % 40)}%)`; x.fillRect((i * 97) % 3600, (i * 53) % 2400, 90, 70); }
    return c.toDataURL("image/png").split(",")[1];
  });
  await page.locator('.az-media input[type="file"]').setInputFiles({ name: "big-photo.png", mimeType: "image/png", buffer: Buffer.from(bigPhoto, "base64") });
  check("a large photo is made web-sized before upload, and the owner is told", await until(async () => (await page.getByText("photo made web-sized").count()) > 0, 30000));
  const bigItem = (await j(await api.get(`${B}/api/admin/media`)))?.media?.find((m) => /^big-photo\.webp$/.test(m.filename));
  const bigDims = bigItem && await page.evaluate(async (u) => { const b = await createImageBitmap(await (await fetch(u)).blob()); return [b.width, b.height]; }, bigItem.url);
  check("…as WebP, at most 2560 px on its longer side", bigItem?.url?.endsWith(".webp") && bigDims?.[0] === 2560 && bigDims?.[1] === 1707, JSON.stringify([bigItem?.filename, bigDims]));

  // ── C1 Template library ──────────────────────────────────
  console.log("▸ Template library: browse, preview at full size, install as drafts, publish, discard");
  const lib = async () => j(await api.get(`${B}/api/admin/site-templates`));
  await page.goto(`${B}/en/admin?tab=appearance`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Browse templates" }).click();
  const tl = page.locator(".tl");
  check("the library shows eight templates with pictures", await until(async () => (await tl.locator(".tl-card").count()) === 8 && (await tl.locator(".tl-card img").first().evaluate((i) => i.complete && i.naturalWidth > 0)), 15000));
  await tl.getByRole("button", { name: "Salon & beauty" }).click();
  check("templates can be filtered by kind of business", (await tl.locator(".tl-card").count()) === 1);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "templates.png") });
  await tl.locator('.tl-card[data-template="salon"]').getByRole("button", { name: "Preview", exact: true }).click();
  const pv = tl.locator(".tl-stage iframe").contentFrame();
  check("the preview shows the template's home page in its design", await until(async () => (await pv.locator("main").innerText()).includes("Beautiful nails"), 20000));
  await tl.getByRole("button", { name: "Services & prices" }).click();
  check("…and each of its pages", await until(async () => (await tl.locator(".tl-stage iframe").contentFrame().locator("main").innerText()).includes("Simple, honest prices"), 20000));
  await tl.locator(".tl-stage iframe").contentFrame().locator("header").getByRole("link", { name: "Gallery" }).first().click();
  check("its menu moves between the template's pages inside the preview", await until(async () => (await tl.locator(".tl-stage iframe").contentFrame().locator("main").innerText()).includes("Our work"), 20000) && page.url().includes("/admin"));
  check("…and the page tabs follow", await until(async () => (await tl.getByRole("button", { name: "Gallery", exact: true }).getAttribute("aria-pressed")) === "true", 5000));
  await tl.getByRole("button", { name: "Phone" }).click();
  check("the preview can be seen at phone width", await until(async () => Math.round((await tl.locator(".tl-stage iframe").boundingBox())?.width ?? 0) === 390, 5000));
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "template-preview.png") });
  await tl.getByRole("button", { name: "Use this template" }).click();
  await tl.getByLabel("Business name").fill("E2E Nails");
  await tl.getByRole("button", { name: "Install as drafts" }).click();
  check("installing ends on a clear summary", await until(() => tl.getByText("Your new site is ready as a draft").isVisible(), 30000));
  const installed = await lib();
  const homeNow = await (await fetch(`${B}/en`)).text();
  check("the template waits as drafts (design + pages); visitors see nothing new", installed?.pending?.id === "salon" && installed.pending.pages.length === 6 && !homeNow.includes("Beautiful nails") && !homeNow.includes("E2E Nails") && !homeNow.includes("#9f665b"), JSON.stringify(installed?.pending?.pages?.map((p) => p.slug)));
  const tplHome = installed.pending.pages.find((p) => p.slug === "");
  await tl.getByRole("link", { name: "Open in the editor" }).click();
  const tplCanvas = page.locator('iframe.ed-frame:not([aria-hidden="true"])').contentFrame();
  check("the editor shows the template's home page in the template's design", await until(async () => (await tplCanvas.locator("main").innerText()).includes("Beautiful nails") && /E2E Nails/i.test(await tplCanvas.locator("header").innerText()), 30000)); // the header shows the name in capitals
  await page.goto(`${B}/en/admin?tab=pages`, { waitUntil: "domcontentloaded" });
  const bar = page.locator(".tl-pending");
  check("Pages says a template is waiting to be published", await until(() => bar.isVisible(), 15000) && (await bar.innerText()).includes("Petal"));
  await bar.getByRole("button", { name: "Publish the site" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Publish now" }).click();
  check("Publish puts the design, menu and pages live together", await until(async () => { const h = await (await fetch(`${B}/en`)).text(); return h.includes("Beautiful nails") && h.includes("E2E Nails"); }, 20000) && (await (await fetch(`${B}/en/gallery`)).status) === 200 && !(await lib())?.pending);
  check("the published home page can be undone page by page", !!(await pagesNow()).find((p) => p.id === tplHome.id)?.lastPublishRevision);
  // Another template, discarded: the site stays as it is.
  await api.post(`${B}/api/admin/site-templates`, { data: { action: "install", id: "builder" } });
  await page.goto(`${B}/en/admin?tab=pages`, { waitUntil: "domcontentloaded" });
  await until(() => bar.isVisible(), 15000);
  await bar.getByRole("button", { name: "Discard" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Discard" }).click();
  check("Discard undoes an install and keeps the live site", await until(async () => !(await lib())?.pending, 15000) && (await (await fetch(`${B}/en`)).text()).includes("Beautiful nails") && !(await pagesNow()).some((p) => p.slug === "projects"));
  check("only the owner can use templates", (await (await fetch(`${B}/api/admin/site-templates`)).status) === 403 && (await (await fetch(`${B}/en/admin/template-preview/salon`)).status) === 404);

  check("no script errors", errors.length === 0, errors.slice(0, 3).join(" | "));
} catch (e) {
  failed++;
  fails.push(String(e?.message ?? e));
  console.log("  ✗ crashed:", e?.stack ?? e);
} finally {
  await browser.close().catch(() => {});
  if (server) { if (failed) console.log("--- server log tail ---\n" + server.log().slice(-3000)); server.kill(); }
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) { console.log("Failed:\n - " + fails.join("\n - ")); process.exit(1); }
}
