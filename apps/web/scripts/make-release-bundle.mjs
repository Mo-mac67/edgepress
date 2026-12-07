// Builds the prebuilt Cloudflare bundle attached to each GitHub Release (edgepress-worker.zip).
// Contents: .open-next/ (built app), migrations/, edgepress-worker.mjs + edge.mjs, wrangler.template.jsonc, VERSION.
// The bundle holds no site-specific values: SITE_URL and secrets are set per site at deploy time.
//   node scripts/make-release-bundle.mjs [--skip-build]
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(app, "release-bundle");
const run = (cmd, args, env = {}) => {
  const r = spawnSync(cmd, args, { cwd: app, stdio: "inherit", env: { ...process.env, ...env }, shell: process.platform === "win32" });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

if (!process.argv.includes("--skip-build")) {
  // OpenNext needs a wrangler config to build; a throwaway one with placeholder ids is enough.
  if (!existsSync(join(app, "wrangler.jsonc"))) cpSync(join(app, "wrangler.d1.jsonc.example"), join(app, "wrangler.jsonc"));
  run("npx", ["opennextjs-cloudflare", "build"], { NEXT_TELEMETRY_DISABLED: "1" });
}
if (!existsSync(join(app, ".open-next", "worker.js"))) { console.error("No .open-next/worker.js: build first."); process.exit(1); }

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(join(app, ".open-next"), join(out, ".open-next"), { recursive: true, filter: (p) => !/[\\/]\.open-next[\\/]cache([\\/]|$)/.test(p) });
cpSync(join(app, "migrations"), join(out, "migrations"), { recursive: true });
cpSync(join(app, "deploy", "edgepress-worker.mjs"), join(out, "edgepress-worker.mjs"));
cpSync(join(app, "deploy", "edge.mjs"), join(out, "edge.mjs"));
cpSync(join(app, "deploy", "wrangler.template.jsonc"), join(out, "wrangler.template.jsonc"));
writeFileSync(join(out, "VERSION"), JSON.parse(readFileSync(join(app, "package.json"), "utf8")).version + "\n");
console.log("Release bundle ready in", out);
