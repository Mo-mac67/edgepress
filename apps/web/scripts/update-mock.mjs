// A stand-in for GitHub and the Cloudflare API, for testing the one-click update (lib/one-click-update.ts and
// lib/update-client.ts) without an account: used by workerd-smoke.mjs. It checks what a real API would refuse
// (wrong token, wrong upload session, a version without the site's bindings) and records every deployment.
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { zipSync } from "fflate";

const sha = (b) => createHash("sha256").update(b).digest("hex");
const enc = (s) => new TextEncoder().encode(s);
const jwt = (payload) => `${Buffer.from('{"alg":"none"}').toString("base64url")}.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.sig`;

/** A small package: one module, two static files, the site's migrations plus one new migration. */
export function makePackage({ version = "99.0.0", migrations = [] } = {}) {
  const files = {
    "modules/edgepress-worker.js": enc("export default { fetch() { return new Response('new version'); } };"),
    "assets/BUILD_ID": enc("update-test"),
    "assets/_next/static/app.js": enc("console.log('new version');"),
  };
  const zip = zipSync(files);
  const assets = {
    "/BUILD_ID": { hash: "a".repeat(32), size: files["assets/BUILD_ID"].length, sha256: sha(files["assets/BUILD_ID"]), contentType: "application/octet-stream" },
    "/_next/static/app.js": { hash: "b".repeat(32), size: files["assets/_next/static/app.js"].length, sha256: sha(files["assets/_next/static/app.js"]), contentType: "text/javascript; charset=utf-8" },
  };
  const all = [...migrations, { name: "0099_update_test.sql", sql: "-- one-click update test\nCREATE TABLE IF NOT EXISTS edgepress_update_test (id INTEGER PRIMARY KEY, note TEXT DEFAULT 'a;b');\nCREATE INDEX IF NOT EXISTS edgepress_update_test_note ON edgepress_update_test (note);\n" }];
  const manifest = {
    format: 1, version, createdAt: new Date().toISOString(),
    package: { name: "edgepress-update.zip", size: zip.length, sha256: sha(zip) },
    main_module: "edgepress-worker.js",
    modules: [{ name: "edgepress-worker.js", type: "esm", size: files["modules/edgepress-worker.js"].length, sha256: sha(files["modules/edgepress-worker.js"]) }],
    compatibility_date: "2025-09-23", compatibility_flags: ["nodejs_compat"],
    assets,
    migrations: all.map((m) => ({ ...m, sha256: sha(m.sql) })),
  };
  return { zip, manifest: JSON.stringify(manifest), files };
}

export async function startUpdateMock({ script, token, siteVersion }) {
  const state = {
    pkg: makePackage(),
    attested: true,
    signed: true, // false: the attestation's signature does not check out (4.1: the site checks it itself)
    failRollback: false, // true: Cloudflare refuses to put the previous version back (4.1: reported, never hidden)
    dbRestored: null,
    newVersionAnswers: true, // false: the new version's health check fails (the update must stop)
    deployments: [[{ version_id: "ver-old", percentage: 100 }]],
    versionUploads: [],
    assetUploads: 0,
    errors: [],
  };
  const sessionJwt = jwt({ session: 1 });
  const completionJwt = jwt({ completion: 1 });
  const cfOk = (res, result) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ success: true, errors: [], result })); };
  const cfErr = (res, status, message) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify({ success: false, errors: [{ code: status, message }] })); };
  const body = (req) => new Promise((r) => { const c = []; req.on("data", (d) => c.push(d)); req.on("end", () => r(Buffer.concat(c))); });
  const form = async (req, buf) => new Request("http://x", { method: "POST", headers: { "content-type": req.headers["content-type"] }, body: buf }).formData();
  const live = () => state.deployments.at(-1);

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const p = url.pathname;
    const origin = `http://127.0.0.1:${server.address().port}`;
    try {
      // ── GitHub ──
      if (p.startsWith("/gh-api/")) {
        const release = { tag_name: `v${JSON.parse(state.pkg.manifest).version}`, draft: false, prerelease: false, assets: [{ name: "edgepress-update.json", browser_download_url: `${origin}/gh-dl/edgepress-update.json` }, { name: "edgepress-update.zip", browser_download_url: `${origin}/gh-dl/edgepress-update.zip` }] };
        if (/\/releases\/latest$/.test(p)) return cfRaw(res, release);
        if (/\/releases$/.test(p)) return cfRaw(res, [release]);
        const att = /\/attestations\/sha256:([0-9a-f]{64})$/.exec(p);
        // The mock cannot sign: with the test switch the site accepts a bundle marked e2e (sigstore-verify.ts is
        // unit-tested with GitHub's real attestation of 4.0.0). An unsigned bundle must be refused.
        if (att) return state.attested && att[1] === sha(state.pkg.manifest) ? cfRaw(res, { attestations: [{ bundle: state.signed ? { e2e: true } : { mediaType: "application/vnd.dev.sigstore.bundle.v0.3+json" } }] }) : (res.writeHead(404), res.end("{}"));
      }
      if (p === "/gh-dl/edgepress-update.json") { res.writeHead(200, { "Content-Type": "application/json" }); return res.end(state.pkg.manifest); }
      if (p === "/gh-dl/edgepress-update.zip") { res.writeHead(200, { "Content-Type": "application/zip", "Content-Length": state.pkg.zip.length }); return res.end(Buffer.from(state.pkg.zip)); }

      // ── Cloudflare's routing, for the checks (the version override header picks the version) ──
      if (p.startsWith("/route/")) {
        const override = req.headers["cloudflare-workers-version-overrides"];
        const deployed = live();
        const wanted = override && new RegExp(`^${script}="(ver-[\\w-]+)"$`).exec(override)?.[1];
        const serving = wanted && deployed.some((v) => v.version_id === wanted) ? wanted : deployed.find((v) => v.percentage === 100)?.version_id;
        const broken = serving === "ver-new" && !state.newVersionAnswers;
        const version = serving === "ver-new" ? JSON.parse(state.pkg.manifest).version : siteVersion;
        if (p === "/route/api/health") {
          if (broken) { res.writeHead(503, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ ok: false, version, versionId: serving, storage: "error" })); }
          return cfRaw(res, { ok: true, version, versionId: serving });
        }
        res.writeHead(200, { "Content-Type": "text/html" }); return res.end("<html>ok</html>");
      }

      // ── Cloudflare API ──
      if (!p.startsWith("/cf/client/v4/")) { res.writeHead(404); return res.end(); }
      const auth = req.headers.authorization ?? "";
      const api = p.slice("/cf/client/v4".length);
      if (api === "/accounts/acc-1/workers/assets/upload") {
        if (auth !== `Bearer ${sessionJwt}`) return cfErr(res, 401, "bad upload session");
        const f = await form(req, await body(req));
        const { files } = state.pkg;
        for (const [hash, file] of f.entries()) {
          const want = hash === "a".repeat(32) ? files["assets/BUILD_ID"] : files["assets/_next/static/app.js"];
          if (Buffer.from(await file.text(), "base64").compare(Buffer.from(want)) !== 0) state.errors.push(`asset ${hash} content differs`);
        }
        state.assetUploads++;
        return state.assetUploads % 2 === 0 ? cfOk(res, { jwt: completionJwt }) : cfOk(res, {});
      }
      if (auth !== `Bearer ${token}`) return cfErr(res, 403, "Authentication error");
      if (api === "/user/tokens/verify") return cfOk(res, { status: "active" });
      // 4.1: another account of the same token has a Worker of the same name (another site): listed first, it must
      // not be picked; the site's account is the one serving the site's own version.
      if (api === "/accounts") return cfOk(res, [{ id: "acc-twin", name: "Another site" }, { id: "acc-other" }, { id: "acc-1", name: "This site" }]);
      if (api === `/accounts/acc-twin/workers/scripts/${script}/deployments`) return cfOk(res, { deployments: [{ id: "dep-twin", versions: [{ version_id: "ver-twin", percentage: 100 }] }] });
      if (api.startsWith("/accounts/acc-twin/")) { state.errors.push(`touched the other account: ${req.method} ${api}`); return cfErr(res, 403, "wrong account"); }
      if (api === `/accounts/acc-other/workers/scripts/${script}/deployments`) return cfErr(res, 404, "not found");
      if (api === `/accounts/acc-1/workers/scripts/${script}/deployments`) {
        if (req.method === "GET") return cfOk(res, { deployments: [{ id: "dep", versions: live() }] });
        const d = JSON.parse((await body(req)).toString());
        if (d.strategy !== "percentage" || d.versions.reduce((n, v) => n + v.percentage, 0) !== 100) return cfErr(res, 400, "bad deployment");
        if (state.failRollback && d.versions.length === 1 && d.versions[0].version_id === "ver-old") return cfErr(res, 500, "Internal error");
        state.deployments.push(d.versions);
        return cfOk(res, { id: `dep-${state.deployments.length}` });
      }
      if (api === `/accounts/acc-1/workers/scripts/${script}/versions/ver-old`) return cfOk(res, { id: "ver-old", resources: { bindings: [{ name: "APP_DB", type: "d1", database_id: "db-1" }, { name: "MEDIA", type: "r2_bucket" }, { name: "ASSETS", type: "assets" }, { name: "ADMIN_SECRET", type: "secret_text" }] } });
      if (api === "/accounts/acc-1/d1/database/db-1/time_travel/bookmark") return cfOk(res, { bookmark: "bm-before-update" });
      if (api === "/accounts/acc-1/d1/database/db-1/time_travel/restore" && req.method === "POST") { state.dbRestored = url.searchParams.get("bookmark"); return cfOk(res, { bookmark: state.dbRestored }); }
      if (api === `/accounts/acc-1/workers/scripts/${script}/assets-upload-session`) {
        const { manifest } = JSON.parse((await body(req)).toString());
        if (Object.keys(manifest).length !== 2) state.errors.push("asset manifest size");
        return cfOk(res, { jwt: sessionJwt, buckets: [["a".repeat(32)], ["b".repeat(32)]] });
      }
      if (api === `/accounts/acc-1/workers/scripts/${script}/versions` && req.method === "POST") {
        const f = await form(req, await body(req));
        const meta = JSON.parse(await f.get("metadata").text());
        const mod = f.get("edgepress-worker.js");
        const okMeta = meta.main_module === "edgepress-worker.js" && meta.assets?.jwt === completionJwt && meta.compatibility_date === "2025-09-23"
          && meta.bindings.length === 4 && meta.bindings.every((b) => (b.name === "ASSETS" ? b.type === "assets" : b.type === "inherit"));
        if (!okMeta) state.errors.push(`version metadata: ${JSON.stringify(meta).slice(0, 300)}`);
        if (!mod || mod.type !== "application/javascript+module" || (await mod.text()) !== new TextDecoder().decode(state.pkg.files["modules/edgepress-worker.js"])) state.errors.push("version module");
        state.versionUploads.push(meta);
        return cfOk(res, { id: "ver-new", number: 2 });
      }
      return cfErr(res, 404, `mock: no route ${req.method} ${api}`);
    } catch (e) {
      state.errors.push(String(e));
      res.writeHead(500); res.end();
    }
  });
  function cfRaw(res, obj) { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); }
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { origin: `http://127.0.0.1:${server.address().port}`, state, close: () => server.close() };
}
