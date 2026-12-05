#!/usr/bin/env node
/**
 * 4.0 performance budget: Lighthouse (mobile, simulated slow 4G and a slower CPU, as PageSpeed Insights does) on
 * the public home page of the starter site and of every built-in template, installed and published on a fresh
 * site. Fails when a score is under its threshold or a page sends more than its budget (tests/perf/budget.json).
 *   node tests/perf/run.mjs [--prod] [--no-build] [--only=salon,bistro]
 * The scores of the last run are written to tests/perf/output/report.json (and one Lighthouse HTML report each).
 */
import { execSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import lighthouse from "lighthouse";
const { chromium } = createRequire(import.meta.url)("playwright");

const APP = join(import.meta.dirname, "..", "..");
const OUT = join(import.meta.dirname, "output");
const BUDGET = JSON.parse(readFileSync(join(import.meta.dirname, "budget.json"), "utf8"));
const ONLY = (process.argv.find((a) => a.startsWith("--only=")) ?? "").slice(7).split(",").filter(Boolean);
const PASSWORD = "perf-password-123456";
const SETUP_TOKEN = "perf-setup-token-not-for-production-12345";
const port = Number(process.env.EP_PERF_PORT || 3793);
const B = `http://localhost:${port}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000, step = 250) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch { /* retry */ } await wait(step); }
  return null;
}

const env = { ...process.env, EDGEPRESS_STORAGE: "fs", EDGEPRESS_MEDIA: "fs", DATA_DIR: mkdtempSync(join(tmpdir(), "ep-perf-")), ADMIN_SECRET: "perf-secret-not-for-production-1234567890ab", SETUP_TOKEN, EDGEPRESS_INSECURE_HTTP: "1", NEXT_TELEMETRY_DISABLED: "1" };
const prod = !!process.env.CI || process.argv.includes("--prod");
if (prod && !process.argv.includes("--no-build")) execSync("npm run build", { cwd: APP, env, stdio: "inherit" });
const server = spawn(process.execPath, [join(APP, "node_modules", "next", "dist", "bin", "next"), prod ? "start" : "dev", "-p", String(port)], { cwd: APP, env, stdio: "ignore" });

let failed = 0;
const results = [];
try {
  if (!(await until(async () => (await fetch(`${B}/api/setup`)).ok, 180000, 1000))) throw new Error("server did not start");
  const browser = await chromium.launch({ args: ["--remote-debugging-port=9333"] });
  const admin = await browser.newContext();
  await admin.request.post(`${B}/api/setup`, { data: { siteName: "Perf Studio", password: PASSWORD, setupToken: SETUP_TOKEN } });
  await admin.request.post(`${B}/api/admin/login`, { data: { password: PASSWORD } });
  const api = async (data) => (await admin.request.post(`${B}/api/admin/site-templates`, { data })).json();
  const templates = (await (await admin.request.get(`${B}/api/admin/site-templates`)).json()).templates.map((t) => t.id);
  const targets = [{ id: "starter", install: null }, ...templates.map((id) => ({ id, install: id }))].filter((t) => !ONLY.length || ONLY.includes(t.id));
  mkdirSync(OUT, { recursive: true });

  for (const t of targets) {
    if (t.install) {
      const r = await api({ action: "install", id: t.install });
      if (!r.ok) throw new Error(`install ${t.id}: ${JSON.stringify(r)}`);
      await api({ action: "publish" });
    }
    // Warm the page (the first request compiles nothing in production, but fills caches).
    await fetch(`${B}/en`).then((r) => r.text());
    const { lhr, report } = await lighthouse(`${B}/en`, { port: 9333, output: "html", logLevel: "error" }, { extends: "lighthouse:default", settings: { onlyCategories: ["performance", "accessibility", "best-practices", "seo"], formFactor: "mobile", throttlingMethod: "simulate" } });
    writeFileSync(join(OUT, `${t.id}.html`), report);
    writeFileSync(join(OUT, `${t.id}.json`), JSON.stringify({ audits: Object.fromEntries(Object.entries(lhr.audits).filter(([, a]) => a.score !== null && a.score < 1)) }));
    const score = (k) => Math.round((lhr.categories[k]?.score ?? 0) * 100);
    const items = lhr.audits["resource-summary"]?.details?.items ?? [];
    const kb = (type) => Math.round((items.find((i) => i.resourceType === type)?.transferSize ?? 0) / 1024);
    const r = {
      page: t.id,
      performance: score("performance"), accessibility: score("accessibility"), bestPractices: score("best-practices"), seo: score("seo"),
      lcpMs: Math.round(lhr.audits["largest-contentful-paint"]?.numericValue ?? 0),
      cls: Number((lhr.audits["cumulative-layout-shift"]?.numericValue ?? 0).toFixed(3)),
      tbtMs: Math.round(lhr.audits["total-blocking-time"]?.numericValue ?? 0),
      scriptKb: kb("script"), cssKb: kb("stylesheet"), imageKb: kb("image"), fontKb: kb("font"), totalKb: kb("total"),
    };
    // Accessibility and SEO audits that did not pass (listed even within budget, to fix).
    r.notPassed = ["accessibility", "seo", "best-practices"].flatMap((c) => (lhr.categories[c]?.auditRefs ?? []).filter((a) => a.weight > 0 && (lhr.audits[a.id]?.score ?? 1) < 1).map((a) => a.id));
    const problems = [];
    for (const [k, min] of Object.entries(BUDGET.minScores)) if (r[k] < min) problems.push(`${k} ${r[k]} < ${min}`);
    for (const [k, max] of Object.entries(BUDGET.max)) if (r[k] > max) problems.push(`${k} ${r[k]} > ${max}`);
    // Every accessibility and SEO audit must pass, whatever the score.
    for (const id of r.notPassed) if (!["uses-long-cache-ttl"].includes(id)) problems.push(`audit ${id}`);
    if (problems.length) {
      failed++;
      const fails = Object.values(lhr.audits).filter((a) => a.score !== null && a.score < 0.9 && a.scoreDisplayMode === "binary").map((a) => a.id);
      console.log(`  ✗ ${t.id}: ${problems.join(", ")}${fails.length ? ` (failing audits: ${fails.join(", ")})` : ""}`);
      // Which scripts made the weight (the report is not always at hand: CI logs show this).
      if (r.scriptKb > BUDGET.max.scriptKb) {
        const reqs = (lhr.audits["network-requests"]?.details?.items ?? []).filter((i) => i.resourceType === "Script").sort((a, b) => (b.transferSize ?? 0) - (a.transferSize ?? 0));
        for (const q of reqs.slice(0, 10)) console.log(`      ${Math.round((q.transferSize ?? 0) / 1024)} KB  ${String(q.url).replace(B, "")}`);
        // And who asked for them: the page's HTML, or a script at run time (stack top), in a plain browser tab.
        const html = await (await fetch(`${B}/en`)).text();
        const heavy = reqs.slice(0, 6).map((q) => new URL(q.url).pathname);
        console.log(`      in the HTML: ${heavy.filter((h) => html.includes(h)).map((h) => h.split("/").pop()).join(", ") || "none of them"}`);
        // The client components the page refers to (module id and export), to compare with a build where it passes.
        const refs = [...new Set([...html.matchAll(/I\[(\d+),\[([^\]]*)\],\\?"([^"\\]+)/g)].map((m) => `${m[1]}:${m[3]}`))];
        console.log(`      client components: ${refs.join(" ")}`);
        const ctx = await browser.newContext({ viewport: { width: 412, height: 823 }, isMobile: true });
        const tab = await ctx.newPage();
        const cdp = await ctx.newCDPSession(tab);
        await cdp.send("Network.enable");
        const who = [];
        cdp.on("Network.requestWillBeSent", (e) => {
          if (!/\.js(\?|$)/.test(e.request.url)) return;
          // The script files on the way (sync stack and the async ones before it), outermost last.
          const files = [];
          for (let st = e.initiator?.stack; st; st = st.parent) for (const f of st.callFrames ?? []) { const n = String(f.url).split("/").pop(); if (n && files.at(-1) !== n) files.push(n); }
          who.push(`${new URL(e.request.url).pathname.split("/").pop()} ← ${e.initiator?.type}${files.length ? ` ${files.slice(0, 6).join(" < ")}` : e.initiator?.url ? ` ${String(e.initiator.url).replace(B, "")}` : ""}`);
        });
        await tab.goto(`${B}/en`, { waitUntil: "networkidle" }).catch(() => {});
        await wait(4000);
        for (const h of heavy) { const n = h.split("/").pop(); const line = who.find((w) => w.startsWith(n)); console.log(`      ${line ?? `${n} ← not loaded in a plain tab`}`); }
        await ctx.close();
      }
    } else console.log(`  ✓ ${t.id}: performance ${r.performance}, accessibility ${r.accessibility}, best practices ${r.bestPractices}, SEO ${r.seo}; LCP ${r.lcpMs} ms, CLS ${r.cls}; ${r.totalKb} KB (JS ${r.scriptKb} KB)${r.notPassed.length ? ` · not passed: ${r.notPassed.join(", ")}` : ""}`);
    results.push(r);
  }
  writeFileSync(join(OUT, "report.json"), JSON.stringify(results, null, 2));
  await browser.close();
} catch (e) {
  failed++;
  console.error(e);
} finally {
  server.kill();
}
console.log(`\n${results.length - (failed > results.length ? results.length : failed)} within budget, ${failed} over`);
process.exit(failed ? 1 : 0);
