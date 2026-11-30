// Build step (Workers Builds): download the latest EdgePress release, verify it, unpack it into ./bundle.
// Verification is strict: the SHA-256 must match, and GitHub's signed build attestation must name this exact
// file and the official release workflow. Any failure stops the build, so nothing unverified is deployed.
import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { unzipSync } from "fflate";

const REPO = "Mo-mac67/edgepress";
const BASE = `https://github.com/${REPO}/releases/latest/download`;
const out = join(process.cwd(), "bundle");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, as = "buffer") {
  for (let i = 1; ; i++) {
    let res;
    try { res = await fetch(url, { headers: { "User-Agent": "edgepress-deploy", Accept: url.includes("api.github.com") ? "application/vnd.github+json" : "*/*" } }); }
    catch (e) { if (i >= 4) throw e; await sleep(5000 * i); continue; } // network hiccup: retry
    if (res.ok) return as === "json" ? res.json() : as === "text" ? res.text() : new Uint8Array(await res.arrayBuffer());
    if (i >= 4 || (res.status !== 403 && res.status !== 429 && res.status < 500)) throw new Error(`${url}: HTTP ${res.status}`);
    await sleep(5000 * i);
  }
}

const zip = await get(`${BASE}/edgepress-worker.zip`);
const want = String(await get(`${BASE}/edgepress-worker.zip.sha256`, "text")).trim().split(/\s+/)[0].toLowerCase();
const have = createHash("sha256").update(zip).digest("hex");
if (want !== have) throw new Error("Checksum mismatch: the download is corrupted or was tampered with.");
console.log("Checksum verified");

const att = await get(`https://api.github.com/repos/${REPO}/attestations/sha256:${have}`, "json");
const ok = (att.attestations ?? []).some((a) => {
  try {
    const st = JSON.parse(Buffer.from(a.bundle.dsseEnvelope.payload, "base64").toString("utf8"));
    const wf = st.predicate.buildDefinition.externalParameters.workflow;
    return st.subject.some((s) => s.digest.sha256 === have) && wf.repository.toLowerCase() === `https://github.com/${REPO}`.toLowerCase() && wf.path === ".github/workflows/release.yml";
  } catch { return false; }
});
if (!ok) throw new Error("No valid build attestation from the official EdgePress release workflow. Nothing was deployed.");
console.log("Build provenance verified (GitHub attestation)");

rmSync(out, { recursive: true, force: true });
const files = unzipSync(zip);
for (const [name, data] of Object.entries(files)) {
  if (name.endsWith("/") || name.includes("..") || name === "wrangler.template.jsonc") continue;
  const target = join(out, name);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, data);
}
console.log(`EdgePress ${new TextDecoder().decode(files.VERSION ?? new Uint8Array()).trim()} unpacked`);
