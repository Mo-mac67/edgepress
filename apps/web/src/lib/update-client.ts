import { unzipSync } from "fflate";

/**
 * 4.0 one-click update, the part that runs in the admin's browser (it also runs in Node for tests). The site's
 * running version does the talking to Cloudflare and GitHub (/api/admin/update/run); the heavy work happens here:
 * the package is downloaded, every file checked against the attested manifest, unpacked and uploaded. The new
 * version goes live only after it answers correctly at 0 % (version override); otherwise the previous version is
 * put back. Plain TypeScript (types are only annotations) so Node can run it as it is.
 */
export type UpdateStep = "plan" | "download" | "verify" | "assets" | "migrate" | "upload" | "trial" | "check" | "deploy" | "confirm" | "done";
export type UpdateProgress = { step: UpdateStep; done?: number; total?: number; note?: string };
export type PlannedRun = {
  id: string; from: string; to: string; script: string; prevVersionId: string; bookmark?: string;
  bindings: { name: string; type: string }[];
  manifest: {
    version: string; main_module: string; compatibility_date: string; compatibility_flags: string[];
    package: { sha256: string; size: number };
    modules: { name: string; type: string; size: number; sha256: string }[];
    assets: Record<string, { hash: string; size: number; sha256: string; contentType: string }>;
  };
};
export interface UpdateClientOptions {
  token: string;
  /** Site origin ("" in the admin). */
  base?: string;
  /** Extra headers for every call to the site (tests: the session cookie). */
  headers?: Record<string, string>;
  /** Where the new version is checked with the override header (tests: a mock of Cloudflare's routing). */
  checkBase?: string;
  fetch?: typeof fetch;
  onProgress?: (p: UpdateProgress) => void;
  /** Seconds to wait for the new version to answer (default 90). */
  patience?: number;
}

const MIME: Record<string, string> = { esm: "application/javascript+module", commonjs: "application/javascript", wasm: "application/wasm", text: "text/plain", data: "application/octet-stream" };

async function sha256(data: Uint8Array): Promise<string> {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", copy.buffer));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const jwtPayload = (jwt: string): Record<string, unknown> => {
  try { return JSON.parse(atob(jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))); } catch { return {}; }
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const blob = (bytes: Uint8Array, type: string) => { const c = new Uint8Array(bytes.byteLength); c.set(bytes); return new Blob([c.buffer], { type }); };

export async function runOneClickUpdate(o: UpdateClientOptions): Promise<PlannedRun> {
  const f = o.fetch ?? fetch;
  const base = o.base ?? "";
  const say = (p: UpdateProgress) => o.onProgress?.(p);
  const api = async (step: string, init: RequestInit = {}, withToken = true) => {
    const res = await f(`${base}/api/admin/update/run?step=${step}`, { method: "POST", ...init, headers: { ...(o.headers ?? {}), ...(withToken ? { "X-EP-CF-Token": o.token } : {}), ...(init.headers ?? {}) } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `${step}: HTTP ${res.status}`);
    return data;
  };
  const json = (body: unknown): RequestInit => ({ body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });

  say({ step: "plan" });
  const run = (await api("plan", json({}))).run as PlannedRun;
  const m = run.manifest;
  let deployed = false;
  try {
    // Download and check.
    say({ step: "download", total: m.package.size });
    const res = await f(`${base}/api/admin/update/run?step=package`, { headers: o.headers });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Download failed (HTTP ${res.status})`);
    const zip = new Uint8Array(await res.arrayBuffer());
    say({ step: "verify" });
    if ((await sha256(zip)) !== m.package.sha256) throw new Error("The downloaded package does not match its checksum.");
    const files = unzipSync(zip);
    const file = async (path: string, digest: string) => {
      const data = files[path];
      if (!data || (await sha256(data)) !== digest) throw new Error(`The package file ${path} does not match its checksum.`);
      return data;
    };
    const modules = [] as { name: string; type: string; data: Uint8Array }[];
    for (const mod of m.modules) modules.push({ name: mod.name, type: mod.type, data: await file(`modules/${mod.name}`, mod.sha256) });

    // Static files Cloudflare does not have yet.
    const session = await api("assets-session", json({}));
    let completion = session.jwt as string;
    const buckets = (session.buckets ?? []) as string[][];
    const byHash = new Map(Object.entries(m.assets).map(([path, a]) => [a.hash, { path, ...a }]));
    const single = jwtPayload(session.jwt).wrangler_single_asset_uploads === true;
    const jobs = single ? buckets.flat().map((h) => [h]) : buckets;
    let sent = 0;
    const total = jobs.flat().length;
    say({ step: "assets", done: 0, total });
    const upload = async (bucket: string[]) => {
      for (let attempt = 1; ; attempt++) {
        try {
          let init: RequestInit;
          if (single) {
            const a = byHash.get(bucket[0])!;
            const data = await file(`assets${a.path}`, a.sha256);
            init = { body: blob(data, a.contentType), headers: { "Content-Type": a.contentType, "X-EP-Upload-JWT": session.jwt, "X-EP-Asset-Hash": bucket[0] } };
          } else {
            const form = new FormData();
            for (const h of bucket) {
              const a = byHash.get(h);
              if (!a) throw new Error("Cloudflare asked for a file that is not in the package.");
              const data = await file(`assets${a.path}`, a.sha256);
              form.append(h, new File([toBase64(data)], h, { type: a.contentType }), h);
            }
            init = { body: form, headers: { "X-EP-Upload-JWT": session.jwt } };
          }
          const r = await api("asset-upload", init, false);
          const jwt = (r.result as { jwt?: string } | undefined)?.jwt;
          if (jwt) completion = jwt;
          if (r.success === false) throw new Error(JSON.stringify(r.errors ?? r).slice(0, 200));
          break;
        } catch (e) {
          if (attempt >= 4) throw e;
          await wait(1000 * 2 ** attempt);
        }
      }
      sent += bucket.length;
      say({ step: "assets", done: sent, total });
    };
    const queue = [...jobs];
    await Promise.all(Array.from({ length: Math.min(3, queue.length) }, async () => { for (let b = queue.shift(); b; b = queue.shift()) await upload(b); }));

    say({ step: "migrate" });
    await api("migrate", json({}), false);

    // The new version: same bindings and secrets as the current one, the release's code and settings.
    say({ step: "upload" });
    const metadata = {
      main_module: m.main_module,
      compatibility_date: m.compatibility_date,
      compatibility_flags: m.compatibility_flags,
      bindings: run.bindings.map((b) => (b.type === "assets" ? { name: b.name, type: "assets" } : { name: b.name, type: "inherit" })),
      assets: { jwt: completion, config: {} },
      annotations: { "workers/message": `EdgePress ${m.version} (one-click update from the admin)`, "workers/tag": `v${m.version}` },
    };
    const form = new FormData();
    form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
    for (const mod of modules) form.append(mod.name, new File([blob(mod.data, MIME[mod.type] ?? MIME.data)], mod.name, { type: MIME[mod.type] ?? MIME.data }), mod.name);
    const version = await api("version", { body: form });

    // At 0 %: only requests with the override header reach it.
    say({ step: "trial" });
    await api("trial", json({}));
    deployed = true;
    say({ step: "check" });
    const override = { "Cloudflare-Workers-Version-Overrides": `${run.script}="${version.id}"` };
    const checkBase = o.checkBase ?? base;
    const patience = (o.patience ?? 90) * 1000;
    const healthy = async (extra: Record<string, string>) => {
      const h = await f(`${checkBase}/api/health?update=${run.id}`, { headers: { ...(o.headers ?? {}), ...extra }, cache: "no-store" });
      const d = await h.json().catch(() => ({}));
      // The version id when the site has the version metadata binding; otherwise the release number.
      return h.ok && d.ok === true && d.version === m.version && (!d.versionId || d.versionId === version.id);
    };
    let ok = false;
    for (const end = Date.now() + patience; Date.now() < end && !ok; ) { ok = await healthy(override).catch(() => false); if (!ok) await wait(3000); }
    if (!ok) throw new Error(`The new version did not answer correctly within ${patience / 1000} seconds.`);
    const home = await f(`${checkBase}/?update=${run.id}`, { headers: { ...(o.headers ?? {}), ...override }, cache: "no-store" });
    if (home.status >= 500) throw new Error(`The new version's home page failed (HTTP ${home.status}).`);

    say({ step: "deploy" });
    await api("deploy", json({}));
    say({ step: "confirm" });
    ok = false;
    for (const end = Date.now() + patience; Date.now() < end && !ok; ) { ok = await healthy({}).catch(() => false); if (!ok) await wait(3000); }
    if (!ok) throw new Error("The site did not switch to the new version.");
    say({ step: "done" });
    return run;
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    // Back to the previous version (only needed once something was deployed; the step records the stop anyway).
    // 4.1: if putting it back fails, say so (with what to do by hand) instead of claiming it serves again.
    let notBack = "";
    await api("abort", json({ reason }), true).catch((x) => { notBack = x instanceof Error ? x.message : String(x); });
    if (notBack) throw new Error(`${reason} ${notBack}`);
    throw new Error(deployed ? `${reason} The previous version is serving again.` : reason);
  }
}
