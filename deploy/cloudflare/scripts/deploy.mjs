// Deploy step (Workers Builds): migrate the database, deploy, create any missing secrets, check health, and roll
// back automatically if the new version is not healthy. Secrets that already exist are never changed.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";

const wrangler = (args, opts = {}) => execFileSync("npx", ["wrangler", ...args], { encoding: "utf8", stdio: opts.quiet ? ["ignore", "pipe", "pipe"] : ["ignore", "pipe", "inherit"], env: { ...process.env, CI: "1" } });
let config = readFileSync("wrangler.jsonc", "utf8");
const name = /"name"\s*:\s*"([^"]+)"/.exec(config)?.[1] ?? "edgepress";
const version = readFileSync("bundle/VERSION", "utf8").trim();
let source = "";
try { source = execFileSync("git", ["remote", "get-url", "origin"], { encoding: "utf8" }).trim().replace(/^https:\/\/[^@]+@/, "https://"); } catch {}

// Is this the first deploy? Only a clear "Worker not found" counts as first; any other error stops the deploy, so
// a failed check can never make an existing site look new (and get fresh encryption keys).
// Rate-limit counters are shared by every Worker in an account that uses the same namespace id, so each site
// gets its own pair, derived from its name and repository (stable across deploys, different between sites).
{
  const seed = createHash("sha256").update(`${name}|${source}`).digest();
  const id = (i) => String(100000 + (seed.readUInt32BE(i) % 899999999));
  config = config.replace(/"namespace_id":\s*"23001"/, `"namespace_id": "${id(0)}"`).replace(/"namespace_id":\s*"23002"/, `"namespace_id": "${id(4)}"`);
  writeFileSync("wrangler.jsonc", config);
}

let previous;
try { previous = /"id"/.test(wrangler(["deployments", "list", "--json"], { quiet: true })); }
catch (e) {
  const msg = String(e.stderr ?? "") + String(e.stdout ?? "") + String(e.message ?? "");
  if (!/10007|not found|does not exist|could not be found/i.test(msg)) { console.error("Could not check the existing deployment; stopping without changes.\n" + msg); process.exit(1); }
  previous = false;
}
// Existing secrets are read BEFORE deploying. On an existing site a failed read stops the deploy.
let existing = [];
if (previous) {
  try { existing = JSON.parse(wrangler(["secret", "list", "--format", "json"], { quiet: true })).map((s) => s.name); }
  catch (e) { console.error("Could not read the site's secrets; stopping without changes so no key is ever replaced.\n" + (e.message ?? "")); process.exit(1); }
  if (!existing.includes("ADMIN_SECRET")) { console.error("This site has no ADMIN_SECRET although it was deployed before. Stopping without changes: restore its secrets first."); process.exit(1); }
}

console.log("Applying database migrations…");
wrangler(["d1", "migrations", "apply", "APP_DB", "--remote"]);

console.log(`Deploying EdgePress ${version}…`);
const vars = ["--var", `EDGEPRESS_WORKER_NAME:${name}`, ...(source ? ["--var", `EDGEPRESS_SOURCE_REPO:${source}`] : [])];
const out = wrangler(["deploy", ...vars]);
console.log(out);
const url = /https:\/\/[^\s]+\.workers\.dev/.exec(out)?.[0] ?? "";

// Secrets: generated only for a first deploy, and only those that are missing. Existing values are never replaced.
// SETUP_TOKEN comes from the Deploy form.
if (!previous) {
  try { existing = JSON.parse(wrangler(["secret", "list", "--format", "json"], { quiet: true })).map((s) => s.name); } catch { existing = []; }
}
const make = () => randomBytes(32).toString("hex");
const wanted = { ADMIN_SECRET: make, EDGEPRESS_DATA_KEY: make, EDGEPRESS_BACKUP_SECRET: make, CRON_SECRET: make, EDGEPRESS_BACKUP_TOKEN: make, ...(url ? { SITE_URL: () => url } : {}) };
const keys = ["ADMIN_SECRET", "EDGEPRESS_DATA_KEY", "EDGEPRESS_BACKUP_SECRET"];
const missing = Object.fromEntries(Object.entries(wanted).filter(([k]) => !existing.includes(k) && (!previous || !keys.includes(k))).map(([k, f]) => [k, f()]));
if (Object.keys(missing).length) {
  writeFileSync(".secrets.json", JSON.stringify(missing), { mode: 0o600 });
  try { wrangler(["secret", "bulk", ".secrets.json"], { quiet: true }); } finally { rmSync(".secrets.json", { force: true }); }
  console.log(`Created secrets: ${Object.keys(missing).join(", ")} (values are never printed)`);
}

// Health check address: workers.dev from the deploy output, else the first custom domain in wrangler.jsonc.
const custom = /"pattern"\s*:\s*"([^"*/]+)"/.exec(config)?.[1];
const checkUrl = url || (custom ? `https://${custom}` : "");
if (!checkUrl) { console.log("Deployed (no public address to check)."); process.exit(0); }
console.log("Checking health…");
for (let i = 0; i < 24; i++) {
  try {
    const h = await (await fetch(`${checkUrl}/api/health`, { headers: { "Cache-Control": "no-store" } })).json();
    if (h.ok && h.version === version) { console.log(`Healthy on ${version}: ${checkUrl}`); process.exit(0); }
  } catch {}
  await new Promise((r) => setTimeout(r, 5000));
}
if (previous) {
  console.error("The new version did not report healthy: rolling back to the previous version.");
  try { wrangler(["rollback", "-y", "-m", `Automatic rollback after failed update to ${version}`]); } catch {}
}
process.exit(1); // marks the build as failed, so the daily workflow retries it
