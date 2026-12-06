/**
 * Browser tests of the 4.1.1 sign-in fixes (Playwright, Chromium), each on its own server:
 *   - a forgotten owner password: the one-time page the toolkit opens (#token=…) sets a new password on a site with
 *     its own admin address and owner username, shows that username and address, signs every session out, works once,
 *     then disappears; without the link it explains what is missing;
 *   - the platform master password (SUPERADMIN_PASSWORD) signs in whatever is typed as the username;
 *   - a master password shorter than 12 characters is refused with the reason, not "Incorrect password";
 *   - the sign-in page tells the owner where the reset is; nothing overflows at 390 px.
 *
 *   node tests/e2e/owner-reset.mjs                    boots its own servers (production build when CI is set)
 *   node tests/e2e/owner-reset.mjs --prod --no-build  uses the existing production build
 */
import { spawn, execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const PASSWORD = "e2e-password-123";
const NEW_PASSWORD = "a-new-owner-password-411";
const MASTER = "platform-master-password-411";
const SETUP_TOKEN = "e2e-setup-token-not-for-production-1234567";
const TOKEN = "r".repeat(20) + createHash("sha256").update(String(process.pid)).digest("hex").slice(0, 40);
const APP = join(import.meta.dirname, "..", "..");
const prod = !!process.env.CI || process.argv.includes("--prod");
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

const servers = [];
if (prod && !process.argv.includes("--no-build")) execSync("npm run build", { cwd: APP, stdio: "inherit", env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" } });
async function boot(extra, offset) {
  const port = Number(process.env.EP_E2E_PORT || 3700 + (process.pid % 90)) + offset;
  const B = `http://localhost:${port}`;
  const env = { ...process.env, EDGEPRESS_STORAGE: "fs", DATA_DIR: mkdtempSync(join(tmpdir(), "ep-e2e411-")), ADMIN_SECRET: "e2e-secret-not-for-production-1234567890", SETUP_TOKEN, EDGEPRESS_INSECURE_HTTP: "1", NEXT_TELEMETRY_DISABLED: "1", ...extra };
  const server = spawn(process.execPath, [join(APP, "node_modules", "next", "dist", "bin", "next"), prod ? "start" : "dev", ...(prod ? [] : ["--webpack"]), "-p", String(port)], { cwd: APP, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  server.stdout.on("data", (d) => (log += d));
  server.stderr.on("data", (d) => (log += d));
  server.log = () => log;
  servers.push(server);
  const ok = await until(async () => (await fetch(`${B}/api/setup`)).ok, 180000, 1000);
  if (!ok) throw new Error("server did not start\n" + log.slice(-3000));
  return B;
}

const browser = await chromium.launch();
try {
  // ── Server A: a reset is open (as the toolkit leaves it), a master password is set ──
  const exp = Math.floor(Date.now() / 1000) + 1800;
  const A = await boot({ EDGEPRESS_OWNER_RESET: `${exp}.${createHash("sha256").update(TOKEN).digest("hex")}`, SUPERADMIN_PASSWORD: MASTER }, 0);
  const owner = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const api = owner.request;
  await api.post(`${A}/api/setup`, { data: { siteName: "Salon", password: PASSWORD, setupToken: SETUP_TOKEN } });
  await api.post(`${A}/api/admin/login`, { data: { password: PASSWORD } });
  const sec = await api.post(`${A}/api/admin/security`, { data: { ownerUsername: "salon-owner", adminPath: "studio-desk" } });
  check("the site has its own admin address and owner username", sec.ok());
  check("an earlier session works before the reset", (await api.get(`${A}/api/admin/security`)).ok());

  console.log("▸ the reset page");
  const visitor = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p = await visitor.newPage();
  await p.goto(`${A}/en/admin/reset`, { waitUntil: "domcontentloaded" });
  check("without the toolkit's link it says what is missing and cannot be sent", await until(async () => (await p.getByText("This page needs the link the toolkit opened").count()) === 1 && (await p.locator("form button[type=submit]").isDisabled())));
  await p.close();
  // As the toolkit does it: a fresh browser tab opened straight at the link (the token is only in the fragment).
  const r = await visitor.newPage();
  await r.goto(`${A}/en/admin/reset#token=${TOKEN}`, { waitUntil: "domcontentloaded" });
  check("with the link, the form can be sent", await until(async () => !(await r.locator("form button[type=submit]").isDisabled()), 20000));
  const fields = r.locator("form input[type=password]");
  await until(async () => (await fields.count()) === 2);
  await fields.nth(0).fill("short");
  await fields.nth(1).fill("short");
  await r.locator("form button[type=submit]").click();
  check("a short password is refused on the page", await until(async () => (await r.locator("form [role=alert]").textContent())?.includes("12 characters")));
  await fields.nth(0).fill(NEW_PASSWORD);
  await fields.nth(1).fill(NEW_PASSWORD + "x");
  await r.locator("form button[type=submit]").click();
  check("two different passwords are refused", await until(async () => (await r.locator("form [role=alert]").textContent())?.includes("not the same")));
  await fields.nth(1).fill(NEW_PASSWORD);
  await r.locator("form button[type=submit]").click();
  check("the new password is set", await until(async () => (await r.locator("[data-testid=owner-reset-done]").count()) === 1, 20000));
  check("it shows the owner username", (await r.locator("[data-testid=owner-reset-username]").textContent()) === "salon-owner");
  check("it links to the site's own admin address", (await r.locator("a[href='/en/studio-desk']").count()) === 1);
  check("the token leaves the address bar", !r.url().includes("token"));
  check("nothing overflows at 390 px", await r.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  check("every earlier session was signed out", (await api.get(`${A}/api/admin/security`)).status() === 401);

  console.log("▸ once only");
  check("the page is gone after use", (await fetch(`${A}/en/admin/reset`)).status === 404);
  const again = await fetch(`${A}/api/admin/owner-reset`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: TOKEN, password: "yet-another-password-1" }) });
  check("the same link cannot be used again", again.status === 409, String(again.status));
  check("the toolkit sees it closed", (await (await fetch(`${A}/api/admin/owner-reset`)).json()).open === false);

  console.log("▸ signing in afterwards");
  const login = async (username, password) => (await fetch(`${A}/api/admin/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password }) })).status;
  check("the old password no longer works", (await login("salon-owner", PASSWORD)) === 401);
  const signin = await visitor.newPage();
  await signin.goto(`${A}/en/studio-desk`, { waitUntil: "domcontentloaded" });
  check("the sign-in page says where the reset is", await until(async () => (await signin.getByText("Forgot the owner password?").count()) === 1, 30000));
  await signin.locator("input[autocomplete=username]").fill("salon-owner");
  await signin.locator("input[type=password]").fill(NEW_PASSWORD);
  await signin.getByRole("button", { name: "Sign in" }).click();
  check("the owner signs in with the new password at the site's own address", await until(async () => (await signin.locator("input[type=password]").count()) === 0, 30000));

  console.log("▸ the master password");
  const master = await (await browser.newContext()).newPage();
  await master.goto(`${A}/en/studio-desk`, { waitUntil: "domcontentloaded" });
  await until(async () => (await master.locator("input[type=password]").count()) === 1, 30000);
  await master.locator("input[autocomplete=username]").fill("admin");
  await master.locator("input[type=password]").fill(MASTER);
  await master.getByRole("button", { name: "Sign in" }).click();
  check("SUPERADMIN_PASSWORD signs in even with \"admin\" typed as the username", await until(async () => (await master.locator("input[type=password]").count()) === 0, 30000));

  // ── Server B: no reset open; a master password that is too short ──
  console.log("▸ a master password that is too short");
  const Bs = await boot({ SUPERADMIN_PASSWORD: "short-pw" }, 1);
  check("no reset page without an open reset", (await fetch(`${Bs}/en/admin/reset`)).status === 404);
  await fetch(`${Bs}/api/setup`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ siteName: "B", password: PASSWORD, setupToken: SETUP_TOKEN }) });
  const s = await (await browser.newContext()).newPage();
  await s.goto(`${Bs}/en/admin`, { waitUntil: "domcontentloaded" });
  await until(async () => (await s.locator("input[type=password]").count()) === 1, 30000);
  await s.locator("input[type=password]").fill("short-pw");
  await s.getByRole("button", { name: "Sign in" }).click();
  check("it says why instead of \"Incorrect password\"", await until(async () => (await s.getByText("shorter than 12 characters").count()) === 1, 15000));
  await s.locator("input[type=password]").fill("wrong-password-123");
  await s.getByRole("button", { name: "Sign in" }).click();
  check("any other wrong password is just incorrect", await until(async () => (await s.getByText("Incorrect password.").count()) === 1, 15000));
} catch (e) {
  failed++;
  fails.push(String(e?.message ?? e));
  console.error(e);
  for (const sv of servers) console.error(sv.log().slice(-2000));
} finally {
  await browser.close();
  for (const sv of servers) sv.kill();
}
console.log(`\n${passed} passed, ${failed} failed${fails.length ? `\n  - ${fails.join("\n  - ")}` : ""}`);
process.exit(failed ? 1 : 0);
