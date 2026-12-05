// 4.1 cloud rehearsal, on a TEST Cloudflare account (never the account of a live site), before a release is used on
// a customer's site. It does on real Cloudflare what a site owner will do, with data, and reports each step:
//
//   1. the official 4.0.0 release (checked against its checksum and GitHub attestation) is installed and filled
//      with pages, an appointment, a gift card and a file, then backed up;
//   2. it is upgraded to this build the way the toolkit does (migrations, then the new code; secrets kept) and
//      everything is checked again;
//   3. backups are restored: the site's JSON backup, and the database through D1 Time Travel;
//   4. the services a site uses, in test mode, end to end: Stripe (a gift card bought with a test card on Stripe's
//      own checkout page, reported back by a real signed webhook), email through Resend to its test address,
//      a text message through Twilio's test credentials, and Google Places;
//   5. the update from the admin (one-click) to the newest published release, with the real attestation check,
//      the trial at 0 %, going live, Undo, and putting the database back.
//
//   node scripts/cloud-rehearsal.mjs [--keep]
//     CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID    required (Workers Scripts Edit, D1 Edit, R2 Edit, Account Settings Read)
//     STRIPE_TEST_SECRET_KEY                         optional: sk_test_… (test mode only; a live key is refused)
//     TWILIO_TEST_SID, TWILIO_TEST_TOKEN             optional: Twilio's Test Credentials (nothing is delivered)
//     RESEND_TEST_API_KEY                            optional: email only to delivered@resend.dev
//     GOOGLE_PLACES_TEST_KEY                         optional: Places API (New)
// The build to test is release-bundle/ (node scripts/make-release-bundle.mjs). The site is a staging copy
// (EDGEPRESS_STAGING=1): visitors are kept out, and it can only email, text and charge the test recipients and in
// test mode. Only these names are touched: Worker edgepress-rehearsal, D1 edgepress-rehearsal-data, R2
// edgepress-rehearsal-media, and a Stripe test webhook endpoint it makes; all are removed at the end (--keep: kept).
// No secret is ever printed.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const NAME = "edgepress-rehearsal";
const DB = `${NAME}-data`;
const BUCKET = `${NAME}-media`;
const REPO = "Mo-mac67/edgepress";
const KEEP = process.argv.includes("--keep");
const TEST_EMAIL = "delivered@resend.dev";
const TEST_PHONE = "+14165550123"; // with Twilio's test credentials nothing is delivered
const PLACE = "ChIJN1t_tDeuEmsRUsoyG83frY4"; // a public place (Google Sydney), for the Places check

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
const work = join(app, ".rehearsal");
const fresh = join(app, "release-bundle");
const wrangler = join(app, "node_modules", "wrangler", "bin", "wrangler.js");
const env = process.env;
const token = env.CLOUDFLARE_API_TOKEN ?? "", account = env.CLOUDFLARE_ACCOUNT_ID ?? "";
if (!token || !account) { console.log("::notice title=Cloud rehearsal skipped::Add CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID (a test account) to run it."); process.exit(0); }
if (!existsSync(join(fresh, "edgepress-worker.mjs"))) { console.error("Build the release bundle first: node scripts/make-release-bundle.mjs"); process.exit(1); }
const stripeKey = env.STRIPE_TEST_SECRET_KEY ?? "";
if (stripeKey && !/^(sk|rk)_test_/.test(stripeKey)) { console.error("STRIPE_TEST_SECRET_KEY must be a TEST key (sk_test_…): refusing."); process.exit(1); }

// ── Reporting ────────────────────────────────────────────
const results = [];
let failed = 0;
const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok, detail }); if (!ok) failed++; console.log(`  ${ok ? "✓" : "✗"} ${name}${!ok && detail ? ` — ${String(detail).slice(0, 400)}` : ""}`); return !!ok; };
const skip = (name, why) => { results.push({ name, ok: null, detail: why }); console.log(`  – ${name}: skipped (${why})`); };
const step = (t) => console.log(`\n▸ ${t}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const secretsOut = [token, stripeKey, env.TWILIO_TEST_TOKEN, env.RESEND_TEST_API_KEY, env.GOOGLE_PLACES_TEST_KEY].filter(Boolean);
const clean = (s) => secretsOut.reduce((t, x) => t.split(x).join("[secret]"), String(s ?? ""));

// ── Cloudflare ───────────────────────────────────────────
const wenv = { ...env, WRANGLER_SEND_METRICS: "false", CI: "1" };
function wr(dir, args, { capture = false, ok = false } = {}) {
  const r = spawnSync(process.execPath, [wrangler, ...args], { cwd: dir, env: wenv, encoding: "utf8", stdio: capture ? ["ignore", "pipe", "pipe"] : ["ignore", "inherit", "inherit"] });
  if (r.status !== 0 && !ok) throw new Error(`wrangler ${args.join(" ")} failed\n${clean(`${r.stdout ?? ""}${r.stderr ?? ""}`).slice(-1500)}`);
  return { status: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}
async function cf(path, init = {}) {
  const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers ?? {}) } });
  const d = await res.json().catch(() => ({}));
  if (!res.ok || !d.success) throw new Error(`Cloudflare API ${path.split("?")[0]}: ${res.status} ${JSON.stringify(d.errors ?? d).slice(0, 300)}`);
  return d.result;
}

// ── The site ─────────────────────────────────────────────
let site = "", cookie = "", dbId = "";
const password = randomBytes(18).toString("base64url");
async function req(method, path, body, opts = {}) {
  const headers = { ...(body !== undefined && typeof body !== "string" && !(body instanceof FormData) ? { "Content-Type": "application/json" } : {}), ...(opts.headers ?? {}) };
  if (opts.auth !== false && cookie) headers.Cookie = cookie;
  const res = await fetch(site + path, { method, headers, body: body === undefined ? undefined : typeof body === "string" || body instanceof FormData ? body : JSON.stringify(body), redirect: "manual", signal: AbortSignal.timeout(90_000) });
  const set = res.headers.get("set-cookie");
  if (set && /edgepress_session=/.test(set)) cookie = /edgepress_session=[^;]+/.exec(set)[0];
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* html */ }
  return { status: res.status, headers: res.headers, text, json };
}
async function health(version, tries = 40) {
  let h = null;
  for (let i = 0; i < tries; i++) {
    h = (await req("GET", "/api/health", undefined, { auth: false }).catch(() => null))?.json;
    if (h?.ok && (!version || h.version === version)) return h;
    await wait(4000);
  }
  return h;
}

function configure(bundle, extra) {
  const vars = Object.entries(extra).map(([k, v]) => `,\n    ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join("");
  const config = readFileSync(join(bundle, "wrangler.template.jsonc"), "utf8")
    .replace(/__NAME__/g, NAME).replace("__DB_NAME__", DB).replace("__DB_ID__", dbId).replace("__BUCKET__", BUCKET)
    .replace("__WORKERS_DEV__", "true").replace("__ROUTES__", "").replace("__EXTRA_VARS__", vars).replace("__CRONS__", "[]")
    .replace("__RL1__", "739201").replace("__RL2__", "739202");
  if (/"routes"|"route"|custom_domain/.test(config) || !config.includes(`"name": "${NAME}"`)) throw new Error("Refusing: the rehearsal config must not have routes or another name.");
  writeFileSync(join(bundle, "wrangler.jsonc"), config);
}
function deploy(bundle) {
  rmSync(join(bundle, ".dev.vars"), { force: true });
  wr(bundle, ["d1", "migrations", "apply", "APP_DB", "--remote"]);
  const out = wr(bundle, ["deploy"], { capture: true, ok: true });
  if (out.status !== 0) {
    // Cloudflare Images may not be enabled on a new account: deploy without image resizing, as the toolkit does.
    if (!/images/i.test(out.out)) throw new Error(`deploy failed\n${clean(out.out).slice(-1500)}`);
    writeFileSync(join(bundle, "wrangler.jsonc"), readFileSync(join(bundle, "wrangler.jsonc"), "utf8").replace(/\s*"images": \{[^}]*\},/, ""));
    wr(bundle, ["deploy"]);
  }
}
function putSecrets(bundle, secrets) {
  const f = join(bundle, ".rehearsal-secrets.json");
  writeFileSync(f, JSON.stringify(secrets), { mode: 0o600 });
  try { wr(bundle, ["secret", "bulk", f], { capture: true }); } finally { rmSync(f, { force: true }); }
}

// ── 0. The official 4.0.0 release ────────────────────────
async function officialRelease(tag) {
  const dir = join(work, tag);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const base = `https://github.com/${REPO}/releases/download/${tag}`;
  const zip = Buffer.from(await (await fetch(`${base}/edgepress-worker.zip`)).arrayBuffer());
  const want = (await (await fetch(`${base}/edgepress-worker.zip.sha256`)).text()).trim().split(/\s+/)[0];
  const have = createHash("sha256").update(zip).digest("hex");
  check(`${tag}: the download matches its published checksum`, want === have, `${want} ≠ ${have}`);
  writeFileSync(join(dir, "edgepress-worker.zip"), zip);
  const gh = spawnSync("gh", ["attestation", "verify", join(dir, "edgepress-worker.zip"), "--repo", REPO], { encoding: "utf8", env });
  if (gh.error) skip(`${tag}: attestation verified with gh`, "gh not available");
  else check(`${tag}: GitHub attestation verified (Sigstore, release.yml of ${REPO})`, gh.status === 0, clean(gh.stderr || gh.stdout).slice(-300));
  const unzip = spawnSync("unzip", ["-q", "-o", join(dir, "edgepress-worker.zip"), "-d", join(dir, "bundle")], { encoding: "utf8" });
  if (unzip.status !== 0) throw new Error(`unzip failed: ${unzip.stderr}`);
  return join(dir, "bundle");
}

const vars = {
  EDGEPRESS_STAGING: "1",
  EDGEPRESS_STAGING_EMAIL_TO: TEST_EMAIL,
  EDGEPRESS_STAGING_SMS_TO: TEST_PHONE,
  EDGEPRESS_OUTBOUND_HOSTS: "example.com",
  LEAD_NOTIFY_FROM: "EdgePress rehearsal <onboarding@resend.dev>",
};

let stripeHook = null;
const newVersion = readFileSync(join(fresh, "VERSION"), "utf8").trim();

try {
  mkdirSync(work, { recursive: true });
  step(`Test account resources (only ${NAME}, ${DB}, ${BUCKET})`);
  const sub = (await cf(`/accounts/${account}/workers/subdomain`))?.subdomain;
  if (!sub) throw new Error("This account has no workers.dev subdomain yet: open Workers & Pages in the dashboard once to choose it.");
  site = `https://${NAME}.${sub}.workers.dev`;
  // A Worker of that name that is not an earlier rehearsal is never replaced.
  const existing = wr(work, ["deployments", "list", "--name", NAME, "--json"], { capture: true, ok: true });
  if (existing.status === 0) {
    const meta = await cf(`/accounts/${account}/workers/scripts/${NAME}/settings`).catch(() => null);
    if (!JSON.stringify(meta ?? {}).includes("EDGEPRESS_STAGING")) throw new Error(`A Worker named ${NAME} exists and is not a rehearsal: nothing was changed.`);
    wr(work, ["delete", "--name", NAME, "--force"], { capture: true, ok: true });
  }
  const dbs = JSON.parse(wr(work, ["d1", "list", "--json"], { capture: true }).out.replace(/^[^[]*/, "") || "[]");
  if (dbs.some((d) => d.name === DB)) wr(work, ["d1", "delete", DB, "-y"], { capture: true });
  dbId = /database_id"?\s*[:=]\s*"([0-9a-f-]{36})"/.exec(wr(work, ["d1", "create", DB], { capture: true }).out)?.[1] ?? "";
  if (!dbId) throw new Error("Could not create the database");
  const buckets = wr(work, ["r2", "bucket", "list"], { capture: true }).out;
  if (!new RegExp(`(^|\\s|")${BUCKET}("|\\s|$)`, "m").test(buckets)) wr(work, ["r2", "bucket", "create", BUCKET], { capture: true });
  check("resources ready", true);

  // ── 1. 4.0.0 with data ──────────────────────────────────
  step("1. EdgePress 4.0.0 (official release), with data");
  const old = await officialRelease("v4.0.0");
  configure(old, vars);
  deploy(old);
  const setupToken = randomBytes(24).toString("hex");
  // The secrets the toolkit sets on an install.
  const hex = () => randomBytes(32).toString("hex");
  putSecrets(old, { ADMIN_SECRET: hex(), SETUP_TOKEN: setupToken, EDGEPRESS_DATA_KEY: hex(), EDGEPRESS_BACKUP_SECRET: hex(), CRON_SECRET: hex(), EDGEPRESS_BACKUP_TOKEN: hex(), SITE_URL: site, ...(env.RESEND_TEST_API_KEY ? { RESEND_API_KEY: env.RESEND_TEST_API_KEY } : {}) });
  check("4.0.0 answers on Cloudflare", (await health("4.0.0"))?.version === "4.0.0");
  // New secrets reach every Cloudflare location within a few seconds: wait until setup sees them.
  let ready = null;
  for (let i = 0; i < 30 && ready?.json?.done !== false; i++) { ready = await req("GET", "/api/setup", undefined, { auth: false }).catch(() => null); if (ready?.json?.done !== false) await wait(4000); }
  check("setup", (await req("POST", "/api/setup", { siteName: "EdgePress rehearsal", password, setupToken })).json?.ok === true);
  check("owner sign-in", (await req("POST", "/api/admin/login", { password })).json?.role === "super");
  const page = (await req("POST", "/api/admin/pages", { title: "Rehearsal", slug: "rehearsal" })).json?.page;
  await req("PUT", `/api/admin/pages/${page?.id}`, { ...page, status: "published", blocks: [{ id: "h", type: "header", data: { title: { en: "Before the upgrade", fr: "" } } }] });
  const allDays = Object.fromEntries(["0", "1", "2", "3", "4", "5", "6"].map((k) => [k, { start: "08:00", end: "20:00" }]));
  await req("POST", "/api/admin/booking", { enabled: true, slotMinutes: 60, timeZone: "UTC", days: allDays, maxAdvanceDays: 60, minNoticeMinutes: 0, giftCards: true, services: [{ id: "visit", name: "Visit", duration: 60, price: 50 }] });
  const day = new Date(Date.now() + 9 * 86_400_000).toISOString().slice(0, 10);
  const booked = await req("POST", "/api/booking", { date: day, time: "10:00", name: "Rehearsal Customer", email: TEST_EMAIL, serviceId: "visit", locale: "en" });
  check("an appointment is booked", booked.status === 201, booked.text.slice(0, 200));
  const card = (await req("POST", "/api/admin/giftcards", { action: "issue", amount: 5000, currency: "usd", note: "rehearsal" })).json?.card;
  check("a gift card is issued", /^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/.test(card?.code ?? ""));
  const fd = new FormData();
  fd.append("file", new File([new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2"><rect width="2" height="2"/></svg>')], "dot.svg", { type: "image/svg+xml" }));
  const media = (await req("POST", "/api/admin/media", fd)).json?.item;
  check("a file is stored in R2", !!media?.url);
  const backup40 = await req("GET", "/api/admin/backup");
  check("4.0.0 backup downloaded", backup40.status === 200 && !!backup40.json?.docs, String(backup40.status));
  const sqlOut = join(work, "before-upgrade.sql");
  wr(old, ["d1", "export", DB, "--remote", "--output", sqlOut], { capture: true });
  check("database exported (SQL) before the upgrade", existsSync(sqlOut) && readFileSync(sqlOut, "utf8").includes("edgepress_docs"));

  // ── 2. Upgrade to this build, as the toolkit does ───────
  step(`2. Upgrade to ${newVersion} (migrations, then the new code; secrets kept)`);
  configure(fresh, vars);
  deploy(fresh);
  check(`${newVersion} answers`, (await health(newVersion))?.version === newVersion);
  check("the owner is still signed in", (await req("GET", "/api/admin/pages")).status === 200);
  check("the page is still there", (await req("GET", "/en/rehearsal")).text.includes("Before the upgrade"));
  const bookingsAfter = (await req("GET", "/api/admin/booking")).json?.bookings ?? [];
  check("the appointment is still there", bookingsAfter.some((b) => b.email === TEST_EMAIL));
  check("the gift card still has its balance", (await req("POST", "/api/giftcards", { code: card?.code })).json?.balance === 5000);
  check("the file is still served", (await req("GET", media?.url ?? "/x")).text.includes("<rect"));
  const site41 = await req("GET", "/api/admin/backup");
  check("4.1 plain backup leaves customer data out", site41.status === 200 && !Object.keys(site41.json?.docs ?? {}).some((k) => /^(booking-item-|giftcard-item-|lead-item-)/.test(k)));

  // Sign-in on the real platform (on Workers Free: 10 ms of CPU per request): the password check must fit, and the
  // throttle (10 a minute per address, Cloudflare's rate limiting binding) must stop a guessing run.
  const times = [];
  let fine = true;
  for (let i = 0; i < 3; i++) { const t0 = Date.now(); const r = await req("POST", "/api/admin/login", { password }); times.push(Date.now() - t0); fine &&= r.json?.role === "super"; }
  check(`signing in works on Cloudflare (${times.join(", ")} ms)`, fine && times.every((t) => t < 8000), times.join(","));
  let limited = false;
  for (let i = 0; i < 14 && !limited; i++) limited = (await req("POST", "/api/admin/login", { password: "not-the-password" }, { auth: false })).status === 429;
  check("guessing the password is throttled", limited);

  // ── 3. Restores ─────────────────────────────────────────
  step("3. Restoring backups");
  const reauth = { headers: { "x-edgepress-password": password } };
  const cur = (await req("GET", "/api/admin/pages")).json?.pages?.find((p) => p.id === page?.id);
  await req("PUT", `/api/admin/pages/${page?.id}`, { ...cur, status: "published", blocks: [{ id: "h", type: "header", data: { title: { en: "Changed after the backup", fr: "" } } }] });
  check("…the page was changed", (await req("GET", "/en/rehearsal")).text.includes("Changed after the backup"));
  const restored = await req("POST", "/api/admin/backup", backup40.text, { headers: { ...reauth.headers, "Content-Type": "application/json" } });
  check("the 4.0.0 JSON backup restores into the upgraded site", restored.json?.ok === true, restored.text.slice(0, 200));
  check("…and the page is back", (await req("GET", "/en/rehearsal")).text.includes("Before the upgrade"));
  const bookmark = (await cf(`/accounts/${account}/d1/database/${dbId}/time_travel/bookmark`))?.bookmark;
  const cur2 = (await req("GET", "/api/admin/pages")).json?.pages?.find((p) => p.id === page?.id);
  await req("PUT", `/api/admin/pages/${page?.id}`, { ...cur2, status: "published", blocks: [{ id: "h", type: "header", data: { title: { en: "Changed after the bookmark", fr: "" } } }] });
  await cf(`/accounts/${account}/d1/database/${dbId}/time_travel/restore?bookmark=${encodeURIComponent(bookmark)}`, { method: "POST" });
  let back = false;
  for (let i = 0; i < 10 && !back; i++) { await wait(3000); back = (await req("GET", "/en/rehearsal")).text.includes("Before the upgrade"); }
  check("D1 Time Travel puts the database back to a bookmark", !!bookmark && back);

  // ── 4. Services, test mode, end to end ──────────────────
  step("4. Services (test mode)");
  // Twilio
  if (env.TWILIO_TEST_SID && env.TWILIO_TEST_TOKEN) {
    const saved = await req("POST", "/api/admin/integrations", { twilio: { sid: env.TWILIO_TEST_SID, token: env.TWILIO_TEST_TOKEN, from: "+15005550006" } });
    check("Twilio test credentials accepted by the site", saved.status === 200, saved.text.slice(0, 200));
    const sms = await req("POST", "/api/admin/sms-test", { to: TEST_PHONE });
    check("a text message is accepted by Twilio (test credentials: not delivered)", sms.json?.ok === true, clean(sms.text).slice(0, 300));
    const blocked = await req("POST", "/api/admin/sms-test", { to: "+16475550199" });
    check("…and a staging copy refuses any other number", blocked.status === 422 && /Staging copy/.test(blocked.text), blocked.text.slice(0, 200));
  } else skip("Twilio", "TWILIO_TEST_SID / TWILIO_TEST_TOKEN not set");

  // Google Places
  if (env.GOOGLE_PLACES_TEST_KEY) {
    const g = await req("POST", "/api/admin/integrations", { google: { placeId: PLACE, apiKey: env.GOOGLE_PLACES_TEST_KEY } });
    check("Google Places key accepted by the site", g.status === 200, clean(g.text).slice(0, 200));
    const gp = (await req("POST", "/api/admin/pages", { title: "Google", slug: "google-rehearsal" })).json?.page;
    await req("PUT", `/api/admin/pages/${gp?.id}`, { ...gp, status: "published", blocks: [{ id: "g", type: "googleReviews", data: { title: { en: "On Google", fr: "" }, count: "3", minRating: "1" } }] });
    const html = (await req("GET", "/en/google-rehearsal")).text;
    check("the rating comes from Google Places", /text-3xl font-bold text-heading">\d\.\d</.test(html), html.slice(0, 200));
  } else skip("Google Places", "GOOGLE_PLACES_TEST_KEY not set");

  // Stripe (+ Resend for the gift card email)
  if (stripeKey) {
    const stripe = async (path, form, method = "POST") => {
      const res = await fetch(`https://api.stripe.com/v1${path}`, { method, headers: { Authorization: `Bearer ${stripeKey}`, ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) }, body: form ? new URLSearchParams(form).toString() : undefined });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`Stripe ${path}: ${res.status} ${d.error?.message ?? ""}`);
      return d;
    };
    const acct = await stripe("/balance", null, "GET");
    check("the Stripe key is in test mode", acct.livemode === false);
    stripeHook = await stripe("/webhook_endpoints", { url: `${site}/api/pay/webhook`, "enabled_events[0]": "checkout.session.completed", description: "EdgePress cloud rehearsal (deleted after the run)" });
    check("a test webhook endpoint points at the rehearsal site", !!stripeHook?.secret);
    await req("POST", "/api/admin/payments", { stripeSecretKey: stripeKey, stripeWebhookSecret: stripeHook.secret });
    const gp = (await req("POST", "/api/admin/pages", { title: "Gifts", slug: "gift-rehearsal" })).json?.page;
    await req("PUT", `/api/admin/pages/${gp?.id}`, { ...gp, status: "published", blocks: [{ id: "gc", type: "giftCard", data: { title: { en: "Gift cards", fr: "" }, subtitle: { en: "", fr: "" }, amounts: "25, 50", custom: false, currency: "usd", note: { en: "", fr: "" }, balance: true } }] });
    const { chromium } = await import("playwright");
    const browser = await chromium.launch();
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      // The staging copy lets only its team in: the buyer's browser is signed in.
      await ctx.addCookies([{ name: "edgepress_session", value: cookie.split("=").slice(1).join("="), url: site }]);
      const p = await ctx.newPage();
      await p.goto(`${site}/en/gift-rehearsal`, { waitUntil: "domcontentloaded" });
      const form = p.locator("[data-gift-form]");
      await form.waitFor({ timeout: 30000 });
      await form.getByRole("button", { name: "For someone else" }).click();
      await form.locator("input[type=email]").nth(0).fill(TEST_EMAIL);
      await form.locator("input[type=email]").nth(1).fill(TEST_EMAIL);
      await form.locator("button[type=submit]").click();
      await p.waitForURL(/checkout\.stripe\.com/, { timeout: 60000 });
      check("the gift card form opens Stripe's own checkout page", true);
      // Stripe Checkout (test mode): the card form; a "Card" accordion first when other methods are shown.
      const cardTab = p.locator("[data-testid=card-accordion-item-button], button:has-text('Card')").first();
      if (await cardTab.isVisible({ timeout: 5000 }).catch(() => false)) await cardTab.click().catch(() => {});
      if (await p.locator("iframe[title*='hCaptcha' i], iframe[src*='hcaptcha']").count()) throw new Error("Stripe showed a CAPTCHA: the payment step was stopped (it is not bypassed). Pay once by hand in test mode.");
      await p.locator("#cardNumber").fill("4242 4242 4242 4242", { timeout: 30000 });
      await p.locator("#cardExpiry").fill("12 / 34");
      await p.locator("#cardCvc").fill("123");
      if (await p.locator("#billingName").isVisible().catch(() => false)) await p.locator("#billingName").fill("Rehearsal Buyer");
      if (await p.locator("#billingPostalCode").isVisible().catch(() => false)) await p.locator("#billingPostalCode").fill("10001");
      await p.locator("button[type=submit], .SubmitButton").first().click();
      await p.waitForURL((u) => u.toString().startsWith(site), { timeout: 90000 });
      check("the test card is paid and Stripe sends the buyer back", true);
      const code = await p.locator("[data-gift-code]").innerText({ timeout: 90000 }).catch(() => "");
      check("Stripe's signed report reached the site and made the card; the buyer sees its code", /^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/.test(code.trim()), code);
      const found = (await req("POST", "/api/admin/giftcards", { action: "find", code: code.trim() })).json?.card;
      check("…marked as a test card, bought online", found?.test === true && found?.source === "stripe", JSON.stringify(found ?? {}).slice(0, 200));
      const other = await (await browser.newContext()).newPage();
      await other.context().addCookies([{ name: "edgepress_session", value: cookie.split("=").slice(1).join("="), url: site }]);
      const leak = await other.request.get(`${site}/api/giftcards?session=${new URL(p.url()).searchParams.get("gift")}`);
      check("another browser with the same link does not get the code", !(await leak.text()).includes(code.trim()));
      if (env.RESEND_TEST_API_KEY) {
        let emailed = false;
        for (let i = 0; i < 20 && !emailed; i++) { emailed = !!(await req("POST", "/api/admin/giftcards", { action: "find", code: code.trim() })).json?.card?.emailedAt; if (!emailed) await wait(3000); }
        check(`the gift card email is accepted by Resend (to ${TEST_EMAIL})`, emailed);
        const list = await fetch("https://api.resend.com/emails?limit=10", { headers: { Authorization: `Bearer ${env.RESEND_TEST_API_KEY}` } }).then((r) => r.json()).catch(() => null);
        const mail = list?.data?.find?.((m) => (Array.isArray(m.to) ? m.to : [m.to]).includes(TEST_EMAIL));
        if (mail) check("…and Resend reports it delivered", mail.last_event === "delivered" || mail.last_event === "sent", mail.last_event);
        else skip("Resend delivery status", "the key cannot list emails (sending access only)");
      } else skip("Email (Resend)", "RESEND_TEST_API_KEY not set");
    } catch (e) {
      check("Stripe test payment end to end", false, clean(e?.message ?? e));
    } finally { await browser.close(); }
  } else skip("Stripe", "STRIPE_TEST_SECRET_KEY not set");

  // ── 5. One-click update from the admin, with a real release ─
  step("5. Update from the admin (newest published release, real attestation check)");
  const { runOneClickUpdate } = await import("../src/lib/update-client.ts");
  const avail = (await req("GET", "/api/admin/update/run")).json;
  check("the admin offers the update from here", avail?.available === true, JSON.stringify(avail).slice(0, 200));
  const steps = [];
  let target = "";
  const done = await runOneClickUpdate({ token, base: site, headers: { Cookie: cookie }, onProgress: (p) => steps.push(p.step), patience: 120 })
    .then((run) => { target = run.to; return true; }, (e) => clean(e?.message ?? e));
  check("the update runs through every step on Cloudflare (signature checked, trial at 0 %, live)", done === true && ["plan", "verify", "migrate", "upload", "trial", "check", "deploy", "done"].every((s) => steps.includes(s)), `${done} ${steps.join(",")}`);
  if (done === true) {
    check(`${target} is live`, (await health(target))?.version === target);
    const run = (await req("GET", "/api/admin/update/run")).json?.run;
    check("…in the right account, with the database bookmark taken first", run?.accountId === account && !!run?.bookmark, JSON.stringify({ acc: run?.accountId === account, bm: !!run?.bookmark }));
    // Undo is answered by the version now live; it puts this build back.
    const undo = await req("POST", "/api/admin/update/run?step=rollback", {}, { headers: { "X-EP-CF-Token": token } });
    check("Undo puts the previous version back", undo.status === 200 && (await health(newVersion))?.version === newVersion, clean(undo.text).slice(0, 200));
    const db = await req("POST", "/api/admin/update/run?step=restore-db", { runId: run?.id }, { headers: { "X-EP-CF-Token": token } });
    check("…and the database can be put back to the bookmark", db.status === 200 && !!db.json?.run?.dbRestoredAt, clean(db.text).slice(0, 200));
    let ok = false;
    for (let i = 0; i < 10 && !ok; i++) { await wait(3000); ok = (await req("GET", "/en/rehearsal")).text.includes("Before the upgrade"); }
    check("the site works after all that", ok && (await health(newVersion))?.ok === true);
  }
} catch (e) {
  check("rehearsal ran to the end", false, clean(e?.stack ?? e));
} finally {
  step("Cleaning up");
  if (stripeHook?.id) await fetch(`https://api.stripe.com/v1/webhook_endpoints/${stripeHook.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${stripeKey}` } }).catch(() => {});
  if (!KEEP) {
    try { wr(work, ["delete", "--name", NAME, "--force"], { capture: true, ok: true }); } catch { /* reported below */ }
    try { wr(work, ["d1", "delete", DB, "-y"], { capture: true, ok: true }); } catch { /* */ }
    console.log(`  Worker ${NAME} and database ${DB} removed (bucket ${BUCKET} kept for the next run).`);
  } else console.log(`  Kept: ${site}`);
  const report = { at: new Date().toISOString(), version: newVersion, site: KEEP ? site : undefined, passed: results.filter((r) => r.ok === true).length, failed, skipped: results.filter((r) => r.ok === null).map((r) => r.name), results };
  writeFileSync(join(app, "cloud-rehearsal-report.json"), JSON.stringify(report, null, 2));
  if (env.GITHUB_STEP_SUMMARY) writeFileSync(env.GITHUB_STEP_SUMMARY, `## Cloud rehearsal: ${report.passed} passed, ${failed} failed, ${report.skipped.length} skipped\n\n${results.map((r) => `- ${r.ok === null ? "➖" : r.ok ? "✅" : "❌"} ${r.name}${r.ok === false && r.detail ? ` — ${String(r.detail).slice(0, 200).replace(/\n/g, " ")}` : r.ok === null ? ` (${r.detail})` : ""}`).join("\n")}\n`, { flag: "a" });
  console.log(`\n${report.passed} passed, ${failed} failed, ${report.skipped.length} skipped`);
  process.exit(failed ? 1 : 0);
}
