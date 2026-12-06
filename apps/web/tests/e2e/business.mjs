/**
 * Browser tests of 4.0 business features (Playwright, Chromium):
 *   - a completed appointment gets a private review link (copied from Appointments › List);
 *   - the customer reviews it (stars, words, name, consent), once; a wrong link is refused;
 *   - nothing is public until the owner approves it in Appointments › Reviews; then a Testimonials block set to show
 *     customer reviews displays it, marked as a verified visit; hiding it takes it off the site;
 *   - the Google reviews block stays hidden without a Place ID, then offers Google's review link;
 *   - the booking form offers text messages only when Twilio is connected and the owner turned them on;
 *   - the review page in Persian is right to left; nothing overflows at 390 px.
 *
 *   node tests/e2e/business.mjs                    boots its own server (production build when CI is set)
 *   node tests/e2e/business.mjs --prod --no-build  uses the existing production build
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

let server;
async function boot() {
  if (B) return;
  const port = Number(process.env.EP_E2E_PORT || 3800 + (process.pid % 90));
  B = `http://localhost:${port}`;
  const env = { ...process.env, EDGEPRESS_STORAGE: "fs", DATA_DIR: mkdtempSync(join(tmpdir(), "ep-e2e40b-")), ADMIN_SECRET: "e2e-secret-not-for-production-1234567890", SETUP_TOKEN, EDGEPRESS_INSECURE_HTTP: "1", NEXT_TELEMETRY_DISABLED: "1" };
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
const admin = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await admin.addInitScript(() => { try { localStorage.setItem("ep3-tour-offered", "1"); } catch { /* */ } });
const api = admin.request;
const j = async (r) => { try { return await r.json(); } catch { return null; } };
const visitor = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const inDays = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const allDays = Object.fromEntries(["0", "1", "2", "3", "4", "5", "6"].map((d) => [d, { start: "08:00", end: "20:00" }]));
const live = async (path) => (await fetch(`${B}${path}`, { cache: "no-store" })).text();

try {
  await api.post(`${B}/api/setup`, { data: { siteName: "Business Studio", password: PASSWORD, setupToken: SETUP_TOKEN } });
  await api.post(`${B}/api/admin/login`, { data: { password: PASSWORD } });
  const cfg = await j(await api.post(`${B}/api/admin/booking`, { data: { enabled: true, slotMinutes: 60, timeZone: "UTC", days: allDays, maxAdvanceDays: 30, minNoticeMinutes: 0, askReview: true } }));
  check("the owner can ask for reviews in the thank-you email", cfg?.config?.askReview === true, JSON.stringify(cfg));

  // A page with customer reviews and Google reviews.
  const created = await j(await api.post(`${B}/api/admin/pages`, { data: { slug: "reviews-40", title: "Reviews" } }));
  await api.put(`${B}/api/admin/pages/${created.page.id}`, { data: { intent: "publish", title: { en: "Reviews", fr: "" }, blocks: [
    { id: "hd", type: "header", data: { eyebrow: { en: "", fr: "" }, title: { en: "What clients say", fr: "" }, subtitle: { en: "", fr: "" }, align: "center" } },
    { id: "tm", type: "testimonials", data: { title: { en: "Verified reviews", fr: "", fa: "نظرهای تأییدشده" }, source: "reviews", count: "4", minRating: "1", items: [] } },
    { id: "gr", type: "googleReviews", data: { title: { en: "On Google", fr: "", fa: "در گوگل" }, count: "3", minRating: "1", button: { en: "Review us on Google", fr: "" } } },
  ] } });

  // ── A completed appointment ─────────────────────────────
  console.log("▸ the review link of a completed visit");
  const bookRes = await fetch(`${B}/api/booking`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ date: inDays(2), time: "10:00", name: "Sara Kamali", email: "sara@example.com", locale: "en" }) });
  const booking = (await bookRes.json()).booking ?? {};
  check("a customer books", bookRes.ok && !!booking.id, JSON.stringify(booking));
  const noLink = await api.get(`${B}/api/admin/reviews?link=${booking.id}`);
  check("no review link before the visit is completed", noLink.status() === 404);
  const done = await j(await api.patch(`${B}/api/admin/booking`, { data: { id: booking.id, status: "completed" } }));
  check("the owner marks the visit completed", done?.ok === true);

  const page = await admin.newPage();
  await page.goto(`${B}/en/admin?tab=booking`, { waitUntil: "domcontentloaded", timeout: 120000 });
  await page.getByRole("button", { name: "List", exact: true }).click({ timeout: 60000 });
  check("Appointments › List offers the review link of a completed visit", await until(async () => (await page.locator(`[data-review-link="${booking.id}"]`).count()) === 1, 20000));
  const link = (await j(await api.get(`${B}/api/admin/reviews?link=${booking.id}`)))?.url ?? "";
  check("the review link is private to that visit", new RegExp(`/en/review/${booking.id}\\?t=[a-f0-9]{40}$`).test(link), link);
  const reviewPath = link.replace(/^https?:\/\/[^/]+/, "");

  // ── The customer writes a review ─────────────────────────
  console.log("▸ the customer reviews the visit");
  const v = await visitor.newPage();
  await v.goto(`${B}${reviewPath.replace(/t=[a-f0-9]+/, `t=${"0".repeat(40)}`)}`, { waitUntil: "domcontentloaded" });
  check("a wrong link is refused", await until(async () => (await v.locator("[role=alert]").count()) === 1 && (await v.locator("form").count()) === 0, 10000));
  await v.goto(`${B}${reviewPath}`, { waitUntil: "domcontentloaded" });
  const submit = v.locator("form button[type=submit]");
  check("the form waits for a rating", await until(async () => await submit.isDisabled(), 10000));
  check("the name to show is shortened by default", (await v.locator("form input:not([type=checkbox]):not([name=company])").inputValue()) === "Sara K.");
  check("Google's review link is not offered without a Place ID", (await v.locator('a[href*="search.google.com/local/writereview"]').count()) === 0);
  await v.getByRole("radio", { name: "4 stars" }).click();
  await v.locator("form textarea").fill("Friendly team and a calm, spotless studio.");
  await v.locator("form input[type=checkbox]").check();
  await submit.click();
  check("the customer is thanked and told it waits for approval", await until(async () => (await v.locator("[role=status]").count()) === 1, 10000));
  await v.goto(`${B}${reviewPath}`, { waitUntil: "domcontentloaded" });
  check("a second review for the same visit is not offered", await until(async () => (await v.locator("[role=status]").count()) === 1 && (await v.locator("form").count()) === 0, 10000));
  const again = await fetch(`${B}/api/reviews`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bookingId: booking.id, t: reviewPath.split("t=")[1], rating: 5, text: "Again", name: "X", consent: true }) });
  check("…nor accepted", again.status === 409, String(again.status));

  check("nothing is public before approval", !(await live("/en/reviews-40")).includes("spotless studio"));

  // ── The owner approves ─────────────────────────────────
  console.log("▸ approval and the Testimonials block");
  await page.getByRole("button", { name: "Reviews", exact: true }).click();
  const card = page.locator("[data-review]").first();
  check("the review waits in Appointments › Reviews", await until(async () => (await card.innerText()).includes("spotless studio"), 20000));
  await card.getByRole("button", { name: "Approve" }).click();
  check("the owner approves it", await until(async () => (await j(await api.get(`${B}/api/admin/reviews`)))?.reviews?.[0]?.status === "approved", 10000));
  await v.goto(`${B}/en/reviews-40`, { waitUntil: "domcontentloaded" });
  const shown = await until(async () => { const html = await v.content(); return html.includes("spotless studio") ? html : null; }, 15000);
  check("the Testimonials block shows the approved review", !!shown);
  check("…as a verified visit by the name the customer chose, with its stars", !!shown && shown.includes("Sara K.") && /Verified/i.test(await v.locator("body").innerText()) && (await v.locator('[aria-label="4 / 5"], [aria-label*="4 out of 5"]').count()) >= 1);
  check("the Google reviews block is hidden without a Place ID", (await v.locator("text=On Google").count()) === 0);

  // ── Google Business ──────────────────────────────────────
  console.log("▸ Google Business");
  const bad = await api.post(`${B}/api/admin/integrations`, { data: { google: { placeId: "not a place" } } });
  check("a wrong Place ID is refused", bad.status() === 422 || bad.status() === 400, String(bad.status()));
  // The site in English and Persian, as a business with Persian-speaking customers sets it.
  const s0 = (await j(await api.get(`${B}/api/admin/settings`)))?.settings ?? {};
  await api.post(`${B}/api/admin/settings`, { data: { settings: { ...s0, locales: ["en", "fa"] } } });
  const g = await j(await api.post(`${B}/api/admin/integrations`, { data: { google: { placeId: "ChIJN1t_tDeuEmsRUsoyG83frY4" } } }));
  check("the Place ID is saved", g?.google?.placeId === "ChIJN1t_tDeuEmsRUsoyG83frY4", JSON.stringify(g));
  await v.goto(`${B}/en/reviews-40`, { waitUntil: "domcontentloaded" });
  check("the Google reviews block offers Google's review link", await until(async () => (await v.locator('a[href*="search.google.com/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4"]').count()) >= 1, 15000));
  const b2 = (await (await fetch(`${B}/api/booking`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ date: inDays(3), time: "11:00", name: "Nima Rahimi", email: "nima@example.com", locale: "fa" }) })).json()).booking ?? {};
  await api.patch(`${B}/api/admin/booking`, { data: { id: b2.id, status: "completed" } });
  const faPath = ((await j(await api.get(`${B}/api/admin/reviews?link=${b2.id}`)))?.url ?? "").replace(/^https?:\/\/[^/]+/, "");
  check("the link follows the customer's language", faPath.startsWith(`/fa/review/${b2.id}`), faPath);
  const m = await visitor.newPage({ viewport: { width: 390, height: 844 } });
  await m.goto(`${B}${faPath}`, { waitUntil: "domcontentloaded" });
  check("the Persian review page is right to left", await until(async () => (await m.locator("html").getAttribute("dir")) === "rtl", 10000));
  check("…in Persian", /[؀-ۿ]/.test(await m.locator("h1").innerText()));
  check("…with Google's link offered to everyone, before and whatever they write", (await m.locator('a[href*="search.google.com/local/writereview"]').count()) >= 1);
  check("…and nothing overflows at 390 px", await m.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  await m.close();

  // Hiding takes it off the site.
  const rid = (await j(await api.get(`${B}/api/admin/reviews`)))?.reviews?.[0]?.id;
  await api.patch(`${B}/api/admin/reviews`, { data: { id: rid, status: "hidden" } });
  check("a hidden review leaves the site", await until(async () => !(await live("/en/reviews-40")).includes("spotless studio"), 15000));

  // ── Text messages ────────────────────────────────────────
  console.log("▸ text messages on the booking form");
  // Tomorrow, not today: late in the day (UTC) today has no times left.
  const pickTomorrow = async () => {
    const day = v.locator("[data-booking-widget] [role=option]:not([disabled])").nth(1);
    await day.waitFor({ timeout: 20000 });
    await day.click();
  };
  const smsShown = async () => {
    await v.goto(`${B}/en/embed/booking`, { waitUntil: "domcontentloaded" });
    await pickTomorrow();
    const slot = v.locator("[data-booking-widget] button[aria-pressed]").first();
    await slot.waitFor({ timeout: 20000 });
    await slot.click();
    await v.locator("[data-booking-widget] input[type=email]").waitFor({ timeout: 10000 });
    return (await v.locator("[data-booking-widget] input[type=tel]").count()) > 0;
  };
  await api.post(`${B}/api/admin/booking`, { data: { ...cfg.config, sms: true } });
  check("no phone field while Twilio is not connected", !(await smsShown()));
  const tw = await j(await api.post(`${B}/api/admin/integrations`, { data: { twilio: { sid: `AC${"a1".repeat(16)}`, token: "f0".repeat(16), from: "+14165550123" } } }));
  check("Twilio connects (the token is never sent back)", tw?.twilio?.connected === true && !JSON.stringify(tw).includes("f0".repeat(16)), JSON.stringify(tw));
  check("the booking form offers text messages", await smsShown());
  const optIn = v.locator("[data-booking-widget] input[type=checkbox]");
  check("…the box stays off until a number is typed", await optIn.isDisabled());
  await v.locator("[data-booking-widget] input[type=tel]").fill("+1 416 555 0100");
  check("…and is never ticked for the customer", !(await optIn.isChecked()) && !(await optIn.isDisabled()));
  const badPhone = await fetch(`${B}/api/booking`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ date: inDays(4), time: "12:00", name: "Ali", email: "ali@example.com", phone: "416-555", sms: true }) });
  check("a number without the country code is refused", badPhone.status === 422);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  check("Appointments › Settings shows Google Business and Twilio", await until(async () => (await page.locator("[data-testid=business-integrations]").innerText()).includes("+14165550123"), 20000));
  await api.post(`${B}/api/admin/integrations`, { data: { twilio: null } });
  check("disconnecting Twilio removes the phone field", !(await smsShown()));

  // ── Gift cards ───────────────────────────────────────────
  console.log("▸ gift cards");
  await page.getByRole("button", { name: "Gift cards", exact: true }).click();
  const panel = page.locator("[data-testid=giftcards-panel]");
  await panel.waitFor({ timeout: 20000 });
  check("Appointments › Gift cards says Stripe is not connected yet", /Stripe not connected/.test(await panel.innerText()));
  const issueForm = page.locator("[data-gift-issue]");
  await issueForm.getByLabel("Amount", { exact: true }).fill("80");
  await issueForm.getByRole("combobox").selectOption("usd");
  await issueForm.getByLabel("Recipient's name (optional)").fill("Lea");
  await issueForm.getByRole("button", { name: "Issue" }).click();
  const issuedEl = page.locator("[data-gift-issued]");
  await issuedEl.waitFor({ timeout: 10000 });
  const code = (await issuedEl.innerText()).trim();
  check("the owner issues a gift card and sees its code", /^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/.test(code), code);
  check("…listed with its balance", await until(async () => (await panel.locator("[data-gift]").first().innerText()).includes(code), 10000));
  await panel.locator("label", { hasText: "Accept gift cards in the booking form" }).locator("input").click();
  check("the owner accepts gift cards in the booking form", await until(async () => (await j(await api.get(`${B}/api/admin/booking`)))?.config?.giftCards === true, 10000));

  // The customer books with it (no deposit for this service: noted for the visit).
  await v.goto(`${B}/en/embed/booking`, { waitUntil: "domcontentloaded" });
  await pickTomorrow();
  const gSlot = v.locator("[data-booking-widget] button[aria-pressed]").first();
  await gSlot.waitFor({ timeout: 20000 }); await gSlot.click();
  await v.getByRole("button", { name: "Have a gift card?" }).click();
  await v.locator("[data-booking-widget] input[aria-label='Your name']").fill("Lea Martin");
  await v.locator("[data-booking-widget] input[type=email]").fill("lea@example.com");
  await v.locator("[data-gift-code-input]").fill("AAAA-BBBB-CCCC-DDDD");
  await v.locator("[data-booking-widget] button[type=submit]").click();
  check("a wrong gift card code is refused in the customer's words", await until(async () => /not valid/.test(await v.locator("[data-booking-widget] [role=alert]").innerText()), 10000));
  await v.locator("[data-gift-code-input]").fill(code.toLowerCase().replace(/-/g, " "));
  await v.locator("[data-booking-widget] button[type=submit]").click();
  check("…the right one is noted for the visit", await until(async () => /gift card is noted/i.test(await v.locator("body").innerText()), 10000));
  const gb = (await j(await api.get(`${B}/api/admin/booking`)))?.bookings?.find((b) => b.giftCard);
  check("…and shown with the appointment", gb?.giftCard?.last4 === code.slice(-4), JSON.stringify(gb?.giftCard));

  // Spent at the counter with the code the customer shows.
  const redeemForm = page.locator("[data-gift-redeem]");
  await redeemForm.getByLabel("Gift card code").fill(code);
  await redeemForm.getByRole("button", { name: "Find" }).click();
  await page.locator("[data-gift-found]").waitFor({ timeout: 10000 });
  await page.locator("[data-gift-found] input").fill("30");
  await page.locator("[data-gift-found]").getByRole("button", { name: "Redeem" }).click();
  check("the team spends part of it at the counter", await until(async () => (await j(await api.post(`${B}/api/giftcards`, { data: { code } })))?.balance === 5000, 10000));
  const over = await j(await api.post(`${B}/api/admin/giftcards`, { data: { action: "redeem", id: gb?.giftCard?.id, amount: 6000 } }));
  check("…never more than is left", /left on this card/.test(over?.error ?? ""), JSON.stringify(over));

  // The gift card block, and buying online (Stripe's report of the payment is played back, signed).
  const gp = await j(await api.post(`${B}/api/admin/pages`, { data: { slug: "gift-40", title: "Gifts" } }));
  await api.put(`${B}/api/admin/pages/${gp.page.id}`, { data: { intent: "publish", title: { en: "Gifts", fr: "" }, blocks: [
    { id: "gc", type: "giftCard", data: { title: { en: "Give a visit", fr: "", fa: "یک نوبت هدیه بدهید" }, subtitle: { en: "", fr: "" }, amounts: "25, 50, 100", custom: true, min: "10", max: "300", currency: "usd", note: { en: "No expiry.", fr: "" }, balance: true } },
  ] } });
  await v.goto(`${B}/en/gift-40`, { waitUntil: "domcontentloaded" });
  const gForm = v.locator("[data-gift-form]");
  await gForm.waitFor({ timeout: 15000 });
  check("the gift card block offers its amounts", (await gForm.locator("fieldset").first().locator("button").count()) === 4 && /\$50/.test(await gForm.innerText()));
  await gForm.getByRole("button", { name: "For someone else" }).click();
  check("…and asks who it is for", (await gForm.locator("input[type=email]").count()) === 2);
  await gForm.locator("input[type=email]").nth(0).fill("ana@example.com");
  await gForm.locator("input[type=email]").nth(1).fill("me@example.com");
  await gForm.locator("button[type=submit]").click();
  check("…and says plainly when it cannot be bought online", await until(async () => /cannot be bought online/.test(await gForm.locator("[role=alert]").innerText()), 10000));
  const bal = v.locator("[data-gift-balance]");
  await bal.locator("input").fill(code);
  await bal.locator("button[type=submit]").click();
  check("a visitor checks what is left on a card", await until(async () => /Left on this card: \$50/.test(await bal.innerText()), 10000));

  const WH = "whsec_e2e_gift_40";
  await api.post(`${B}/api/admin/payments`, { data: { stripeSecretKey: "sk_test_e2e_not_real", stripeWebhookSecret: WH } });
  const { createHmac, createHash, randomBytes } = await import("node:crypto");
  // 4.1: the browser that starts the checkout holds a receipt cookie (set by /api/giftcards/checkout); Stripe keeps
  // its hash as metadata. Played back here: this visitor's browser gets the cookie, the report carries the hash.
  const receipt = randomBytes(32).toString("base64url");
  await v.context().addCookies([{ name: "ep_gift_receipt", value: receipt, url: `${B}/api/giftcards` }]);
  const amount = 5000, product = "Gift card · 50.00 USD";
  const marker = createHmac("sha256", "e2e-secret-not-for-production-1234567890").update(JSON.stringify(["stripe-checkout-v1", product, amount, "usd"])).digest("hex");
  const sid = "cs_test_e2e_gift_40";
  const payload = JSON.stringify({ type: "checkout.session.completed", data: { object: { id: sid, object: "checkout.session", mode: "payment", payment_status: "paid", amount_total: amount, currency: "usd", livemode: false, customer_details: { email: "me@example.com" }, metadata: { product, edgepress_checkout: marker, edgepress_giftcard: "1", gift_locale: "en", gift_to_name: "Ana", gift_to_email: "ana@example.com", gift_from: "Mo", gift_receipt: createHash("sha256").update(receipt).digest("hex") } } } });
  const ts = Math.floor(Date.now() / 1000);
  const hook = await fetch(`${B}/api/pay/webhook`, { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": `t=${ts},v1=${createHmac("sha256", WH).update(`${ts}.${payload}`).digest("hex")}` }, body: payload });
  check("a paid gift card checkout makes a card", hook.status === 200, String(hook.status));
  await v.goto(`${B}/en/gift-40?gift=${sid}#gift-gc`, { waitUntil: "domcontentloaded" });
  const result = v.locator("[data-gift-result]");
  check("back from Stripe, the buyer sees the code at once", await until(async () => /^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/.test((await result.locator("[data-gift-code]").innerText()).trim()), 15000));
  check("…marked as a test-mode card", /Test mode/.test(await result.innerText()));
  const stranger = await (await browser.newContext()).newPage();
  await stranger.goto(`${B}/en/gift-40?gift=${sid}#gift-gc`, { waitUntil: "domcontentloaded" });
  check("another browser with the same link does not see the code, only where it was sent (masked)", await until(async () => /a•••@e•••\.com/.test(await stranger.locator("[data-gift-result]").innerText()), 15000) && (await stranger.locator("[data-gift-code]").count()) === 0);
  await stranger.context().close();
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Gift cards", exact: true }).click({ timeout: 60000 });
  check("the owner sees the card bought online, from Mo to Ana, as a test", await until(async () => { const t = await page.locator("[data-gift]").first().innerText(); return /Bought online/.test(t) && /Ana/.test(t) && /Test/.test(t); }, 15000));
  const fa = await visitor.newPage({ viewport: { width: 390, height: 844 } });
  await fa.goto(`${B}/fa/gift-40`, { waitUntil: "domcontentloaded" });
  check("the gift card block in Persian fits a phone", await until(async () => (await fa.locator("[data-gift-form]").count()) === 1, 15000) && (await fa.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)) && /خرید کارت هدیه/.test(await fa.locator("[data-gift-form]").innerText()));
  await fa.close();

  // The admin in Persian: the panels translate (labels and field hints) without freezing the page.
  const faAdmin = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await faAdmin.addInitScript(() => { try { localStorage.setItem("ep3-tour-offered", "1"); localStorage.setItem("ep-admin-lang", "fa"); } catch { /* */ } });
  await faAdmin.request.post(`${B}/api/admin/login`, { data: { password: PASSWORD } });
  const fp = await faAdmin.newPage();
  await fp.goto(`${B}/en/admin?tab=booking`, { waitUntil: "domcontentloaded" });
  await fp.getByRole("button", { name: "کارت‌های هدیه", exact: true }).click({ timeout: 60000 });
  check("Appointments › Gift cards opens in Persian", await until(async () => (await fp.locator("[data-testid=giftcards-panel]").count()) === 1, 15000));
  check("…with its field hints in Persian too", await until(async () => (await fp.locator("[data-testid=giftcards-panel] input[placeholder='جستجوی کد، نام یا ایمیل']").count()) === 1, 5000));
  check("…and the page keeps responding", await Promise.race([fp.evaluate(() => 1).then(() => true), wait(5000).then(() => false)]));
  await fp.locator("[data-testid=giftcards-panel] label", { hasText: "پذیرش کارت هدیه در فرم رزرو" }).locator("input").click();
  check("…its messages (toasts) are in Persian too, right to left", await until(async () => (await fp.locator("[data-admin-overlays][dir=rtl]").innerText()).includes("کارت هدیه"), 8000));
  await fp.getByRole("button", { name: "نظرها", exact: true }).click({ timeout: 10000 });
  check("Appointments › Reviews opens in Persian", await until(async () => (await fp.locator("[data-testid=reviews-panel]").count()) === 1, 15000));
  await faAdmin.close();

  // A custom admin address is served by the public catch-all route: the admin there loads its code on demand, and
  // public pages carry none of it.
  console.log("▸ custom admin address");
  const moved = await j(await api.post(`${B}/api/admin/security`, { data: { adminPath: "studio-desk" } }));
  check("the owner moves the admin to /studio-desk", moved?.ok === true || moved?.adminPath === "studio-desk", JSON.stringify(moved));
  // 4.1: a site-wide script (a code snippet, the custom header and body code) runs on public pages only, never next
  // to the sign-in form or the panel at the custom address.
  const leak = (await j(await api.post(`${B}/api/admin/code-snippets`, { data: { name: "Leak probe", type: "js", code: "window.__epLeak = 1;", placement: "body-end", scope: "site", enabled: true } })))?.snippet;
  await api.post(`${B}/api/admin/theme`, { data: { action: "code", customBodyHtml: "<script>window.__epLeakBody = 1</script>" } });
  const desk = await admin.newPage();
  await desk.goto(`${B}/en/studio-desk?tab=booking`, { waitUntil: "domcontentloaded" });
  check("…the admin works there", await until(async () => (await desk.getByRole("button", { name: "Gift cards", exact: true }).count()) === 1, 60000));
  check("…with no site-wide script of the public site running in the panel", (await desk.evaluate(() => [window.__epLeak, window.__epLeakBody, document.querySelector("[data-ep-snippets], #ep-custom-code, footer")].filter(Boolean).length)) === 0);
  await desk.close();
  const anon = await browser.newContext();
  const ap = await anon.newPage();
  await ap.goto(`${B}/en/studio-desk`, { waitUntil: "domcontentloaded" });
  check("…signed out, it asks to sign in", await until(async () => (await ap.locator("input[type=password]").count()) >= 1, 30000));
  check("…and no site-wide script runs next to the sign-in form", (await ap.evaluate(() => [window.__epLeak, window.__epLeakBody].filter(Boolean).length)) === 0 && !(await (await fetch(`${B}/en/studio-desk`)).text()).includes("__epLeak"));
  await ap.goto(`${B}/en/reviews-40`, { waitUntil: "domcontentloaded" });
  check("…while public pages still run it", await until(async () => (await ap.evaluate(() => window.__epLeak === 1 && window.__epLeakBody === 1)), 15000));
  const scripts = [];
  ap.on("response", (r) => { if (r.url().endsWith(".js")) scripts.push(r.url()); });
  await ap.goto(`${B}/en/reviews-40`, { waitUntil: "networkidle" });
  const adminJs = [];
  for (const u of scripts) { const t = await (await fetch(u)).text(); if (/giftcards-panel|Undo last publish/.test(t)) adminJs.push(u.split("/").pop()); }
  check("…and a public page loads none of the admin's code", adminJs.length === 0, adminJs.join(", "));
  await anon.close();
  if (leak?.id) await api.delete(`${B}/api/admin/code-snippets/${leak.id}`);
  await api.post(`${B}/api/admin/theme`, { data: { action: "code", customBodyHtml: "" } });
  await api.post(`${B}/api/admin/security`, { data: { adminPath: "admin" } });
  await page.close();
} catch (e) {
  failed++;
  fails.push(String(e?.message ?? e));
  console.error(e);
  if (server?.log) console.error(server.log().slice(-3000));
} finally {
  await browser.close();
  server?.kill();
}
console.log(`\n${passed} passed, ${failed} failed${fails.length ? `\n  - ${fails.join("\n  - ")}` : ""}`);
process.exit(failed ? 1 : 0);
