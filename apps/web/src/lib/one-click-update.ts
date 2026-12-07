import "server-only";
import { readJsonDoc, writeJsonDoc } from "./storage";
import { APP_VERSION, isNewerVersion } from "./update-check";
import { AttestationError, verifyAttestation, type SigstoreBundle } from "./sigstore-verify";

/**
 * 4.0 one-click update (Updates › Update from here), for sites installed with the toolkit.
 *
 * The owner pastes a short-lived Cloudflare API token. The site never stores it: each request carries it. The
 * running (old) version orchestrates and stays live until the new one is proven:
 *   plan       token checked; this Worker, its account, current version and database found; the release's
 *              edgepress-update.json fetched from GitHub and its attestation confirmed; a D1 Time Travel bookmark
 *              recorded (the database as it was before the update)
 *   package    the release package streamed to the admin, which checks every file's sha256 (the browser does the
 *              heavy work: a Worker on the free plan has 10 ms of CPU per request)
 *   assets     static files uploaded to Cloudflare (only the ones Cloudflare does not have yet)
 *   migrate    the database migrations of the release applied through the site's own D1 binding (recorded in
 *              d1_migrations like wrangler does); migrations only add, so the running version keeps working
 *   version    the new version uploaded, keeping every binding and secret of the current one (type "inherit")
 *   trial      deployed at 0 %: visitors still get the current version; the admin tests the new one with the
 *              Cloudflare-Workers-Version-Overrides header
 *   deploy     100 % once it answers; abort and rollback put the previous version back at 100 %.
 * 4.1: the account is the one whose deployment is the version answering this request (version metadata), never
 * merely the first account with a Worker of the same name; the attestation is checked here, signature and all
 * (sigstore-verify.ts), not only looked up; a failed abort or rollback is reported, never hidden; and the owner can
 * also put the database back to the bookmark taken before the update (D1 Time Travel), knowing what that discards.
 * Only api.cloudflare.com (this account, this Worker, its database) and the configured GitHub repository are
 * reached; the proxy steps forward request bodies as they come (no parsing).
 */

export const RUN_KEY = "update-run.json";
const HISTORY_KEY = "update-history.json";
const FINAL = new Set(["live", "aborted", "rolled-back", "failed"]);
type RunState = "planned" | "assets" | "migrated" | "uploaded" | "trial" | "live" | "aborted" | "rolled-back" | "failed";
export type Migration = { name: string; sha256: string; sql: string };
export interface UpdateManifest {
  format: number;
  version: string;
  package: { name: string; size: number; sha256: string };
  main_module: string;
  modules: { name: string; type: string; size: number; sha256: string }[];
  compatibility_date: string;
  compatibility_flags: string[];
  assets: Record<string, { hash: string; size: number; sha256: string; contentType: string }>;
  migrations: Migration[];
}
export interface UpdateRun {
  id: string;
  state: RunState;
  /** 4.1: when the database was put back to `bookmark`, and the problem if that failed. */
  dbRestoredAt?: string;
  problem?: string;
  from: string;
  to: string;
  accountId: string;
  script: string;
  prevVersionId: string;
  newVersionId?: string;
  dbId?: string;
  bookmark?: string;
  packageUrl: string;
  manifestDigest: string;
  bindings: { name: string; type: string }[];
  startedAt: string;
  finishedAt?: string;
  log: { at: string; msg: string }[];
  manifest: UpdateManifest;
}

// Tests point both APIs at a local mock (only with the test switch EDGEPRESS_E2E_FAULTS=1).
const testOrigin = () => (process.env.EDGEPRESS_E2E_FAULTS === "1" ? (process.env.EDGEPRESS_UPDATE_TEST_ORIGIN ?? "").replace(/\/$/, "") : "");
const CF = () => (testOrigin() ? `${testOrigin()}/cf/client/v4` : "https://api.cloudflare.com/client/v4");
const GH = () => (testOrigin() ? `${testOrigin()}/gh-api` : "https://api.github.com");
const DOWNLOAD_HOSTS = /^https:\/\/github\.com\//;
const repo = () => {
  const r = process.env.EDGEPRESS_UPDATE_REPO?.trim() ?? "";
  return /^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(r) ? r : "";
};
const scriptName = () => {
  const s = process.env.EDGEPRESS_WORKER_NAME?.trim() ?? "";
  return /^[a-z0-9][a-z0-9_-]{0,62}$/.test(s) ? s : "";
};

export class UpdateError extends Error {
  constructor(message: string, readonly status = 422) { super(message); }
}

/** Whether this site can update itself from the admin, and why not. */
export function oneClickAvailability(): { available: boolean; reason?: string } {
  if (process.env.EDGEPRESS_SOURCE_REPO?.trim()) return { available: false, reason: "This site updates itself from its GitHub repository." };
  if (!scriptName()) return { available: false, reason: "This site was not installed with the EdgePress toolkit on Cloudflare." };
  if (process.env.EDGEPRESS_STORAGE !== "d1") return { available: false, reason: "The site does not store its data in Cloudflare D1." };
  if (!repo()) return { available: false, reason: "No update source is set (EDGEPRESS_UPDATE_REPO)." };
  return { available: true };
}

async function cf<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${CF()}${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.body && typeof init.body === "string" ? { "Content-Type": "application/json" } : {}), ...(init.headers ?? {}) } });
  const d = (await res.json().catch(() => null)) as { success?: boolean; result?: T; errors?: { code?: number; message?: string }[] } | null;
  if (!res.ok || !d?.success) {
    const msg = d?.errors?.map((e) => e.message).filter(Boolean).join("; ") || `HTTP ${res.status}`;
    if (res.status === 401 || res.status === 403) throw new UpdateError(`Cloudflare refused the token for this step (${msg}). Check its permissions: Workers Scripts Edit, D1 Edit, Account Settings Read.`, 403);
    throw new UpdateError(`Cloudflare: ${msg}`);
  }
  return d.result as T;
}

async function gh<T>(path: string): Promise<T> {
  const res = await fetch(`${GH()}${path}`, { headers: { accept: "application/vnd.github+json", "user-agent": "edgepress-one-click-update" }, signal: AbortSignal.timeout(15000) });
  if (res.status === 403 || res.status === 429) throw new UpdateError("GitHub is limiting requests from Cloudflare right now. Try again in an hour.", 503);
  if (!res.ok) throw new UpdateError(`GitHub: HTTP ${res.status} for ${path.split("?")[0]}`, res.status === 404 ? 404 : 502);
  return (await res.json()) as T;
}

const sha256Hex = async (data: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(data)))].map((b) => b.toString(16).padStart(2, "0")).join("");

type Release = { tag_name: string; prerelease: boolean; draft: boolean; assets: { name: string; browser_download_url: string }[] };

/** The release to install: the latest stable one, or (on a release candidate) the newest release of any kind. */
async function pickRelease(): Promise<Release> {
  const onCandidate = APP_VERSION.includes("-");
  const releases = onCandidate ? await gh<Release[]>(`/repos/${repo()}/releases?per_page=10`) : [await gh<Release>(`/repos/${repo()}/releases/latest`)];
  const newest = releases.filter((r) => !r.draft && /^v?\d+\.\d+\.\d+(-[\w.]+)?$/.test(r.tag_name)).sort((a, b) => (isNewerVersion(a.tag_name, b.tag_name) ? -1 : 1))[0];
  if (!newest || !isNewerVersion(newest.tag_name, APP_VERSION)) throw new UpdateError(`EdgePress ${APP_VERSION} is up to date.`, 409);
  return newest;
}

export const readRun = () => readJsonDoc<UpdateRun | null>(RUN_KEY, null);
async function saveRun(run: UpdateRun, msg?: string) {
  if (msg) run.log = [...run.log, { at: new Date().toISOString(), msg }].slice(-40);
  if (FINAL.has(run.state)) {
    run.finishedAt ??= new Date().toISOString();
    const history = await readJsonDoc<Omit<UpdateRun, "manifest">[]>(HISTORY_KEY, []);
    const summary: Omit<UpdateRun, "manifest"> & { manifest?: unknown } = { ...run };
    delete summary.manifest;
    await writeJsonDoc(HISTORY_KEY, [summary, ...history.filter((h) => h.id !== run.id)].slice(0, 10));
  }
  await writeJsonDoc(RUN_KEY, run);
}
/** The run without the parts the admin does not need (SQL). */
export function publicRun(run: UpdateRun | null) {
  if (!run) return null;
  const { manifest, ...rest } = run;
  return { ...rest, manifest: { ...manifest, migrations: manifest.migrations.map(({ name, sha256 }) => ({ name, sha256 })) } };
}
export const updateHistory = () => readJsonDoc<Omit<UpdateRun, "manifest">[]>(HISTORY_KEY, []);

type Deployment = { id: string; versions: { version_id: string; percentage: number }[] };

/** The Cloudflare version answering this request (version_metadata binding), when there is one. */
async function ownVersionId(): Promise<string | undefined> {
  if (testOrigin()) return process.env.EDGEPRESS_UPDATE_TEST_VERSION_ID || undefined;
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    const id = ((getCloudflareContext().env as Record<string, unknown>).CF_VERSION_METADATA as { id?: string } | undefined)?.id;
    return typeof id === "string" && id ? id : undefined;
  } catch { return undefined; }
}

/** 4.1: the attestation of the manifest, checked on its own (one valid bundle is enough). */
async function checkAttestation(digest: string): Promise<void> {
  const att = await gh<{ attestations?: { bundle?: SigstoreBundle }[] }>(`/repos/${repo()}/attestations/sha256:${digest}`).catch((e) => { if (e instanceof UpdateError && e.status === 404) return { attestations: [] }; throw e; });
  const bundles = (att.attestations ?? []).map((a) => a.bundle).filter((b): b is SigstoreBundle => !!b);
  if (!bundles.length) throw new UpdateError("GitHub has no build attestation for this update package: it is not installed.", 409);
  // The end-to-end tests serve a mock GitHub that cannot sign; the real checks are unit-tested with a real bundle.
  if (testOrigin() && bundles.some((b) => (b as { e2e?: boolean }).e2e === true)) return;
  let why = "";
  for (const b of bundles) {
    try { await verifyAttestation(b, { digest, repo: repo(), workflow: ".github/workflows/release.yml" }); return; }
    catch (e) { why = e instanceof AttestationError ? e.message : "The attestation could not be checked"; }
  }
  throw new UpdateError(`The update package's signature did not check out (${why}): it is not installed.`, 409);
}
type VersionDetail = { id: string; resources?: { bindings?: { name: string; type: string; database_id?: string; id?: string }[] } };

/** Step 1. */
export async function planUpdate(token: string): Promise<UpdateRun> {
  const can = oneClickAvailability();
  if (!can.available) throw new UpdateError(can.reason ?? "Not available here.", 400);
  const script = scriptName();
  const verified = await cf<{ status?: string }>(token, "/user/tokens/verify");
  if (verified?.status !== "active") throw new UpdateError("This Cloudflare token is not active.", 403);
  const running = await readRun();
  if (running && !FINAL.has(running.state) && Date.now() - new Date(running.startedAt).getTime() < 30 * 60_000) throw new UpdateError("An update is already running. Wait for it to finish (or 30 minutes).", 409);
  const accounts = await cf<{ id: string; name?: string }[]>(token, "/accounts?per_page=50");
  // 4.1: this site's account is the one whose current deployment is the version answering this request. Without
  // version metadata (older installs), the token must reach exactly one account with a Worker of this name.
  const own = await ownVersionId();
  const found: { id: string; name?: string; deployments: Deployment[] }[] = [];
  for (const a of accounts.slice(0, 50)) {
    let deps: Deployment[];
    try { deps = (await cf<{ deployments: Deployment[] }>(token, `/accounts/${a.id}/workers/scripts/${script}/deployments`)).deployments ?? []; }
    catch { continue; /* not in this account */ }
    if (!own || deps[0]?.versions.some((v) => v.version_id === own)) found.push({ id: a.id, name: a.name, deployments: deps });
  }
  if (!found.length) throw new UpdateError(own ? `The token reaches no account where the Worker "${script}" is this site's running version. Make it for the account this site runs in, with Workers Scripts Edit.` : `The token cannot reach the Worker "${script}". Make it for the account this site runs in, with Workers Scripts Edit.`, 403);
  if (found.length > 1) throw new UpdateError(`The token reaches ${found.length} accounts with a Worker named "${script}" (${found.map((f) => f.name ?? f.id.slice(0, 8)).join(", ")}). Make the token for this site's account only.`, 409);
  const accountId = found[0].id;
  const deployments = found[0].deployments;
  const current = deployments[0];
  if (!current || current.versions.length !== 1 || current.versions[0].percentage !== 100) throw new UpdateError("A gradual deployment is in progress on Cloudflare: finish it in the dashboard first.", 409);
  const prevVersionId = current.versions[0].version_id;
  const detail = await cf<VersionDetail>(token, `/accounts/${accountId}/workers/scripts/${script}/versions/${prevVersionId}`);
  const bindings = (detail.resources?.bindings ?? []).map((b) => ({ name: b.name, type: b.type }));
  const db = detail.resources?.bindings?.find((b) => b.type === "d1" && b.name === "APP_DB");
  if (!bindings.some((b) => b.type === "assets")) throw new UpdateError("The current version has no static assets binding: update with the toolkit once.", 409);

  const release = await pickRelease();
  const to = release.tag_name.replace(/^v/, "");
  const jsonAsset = release.assets.find((a) => a.name === "edgepress-update.json");
  const zipAsset = release.assets.find((a) => a.name === "edgepress-update.zip");
  if (!jsonAsset || !zipAsset) throw new UpdateError(`EdgePress ${to} cannot be installed from the admin (no update package): update with the toolkit.`, 409);
  for (const u of [jsonAsset.browser_download_url, zipAsset.browser_download_url]) if (!DOWNLOAD_HOSTS.test(u) && !(testOrigin() && u.startsWith(testOrigin()))) throw new UpdateError("Unexpected download address in the release.", 502);
  const res = await fetch(jsonAsset.browser_download_url, { redirect: "follow", signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new UpdateError(`Could not download the update manifest (HTTP ${res.status}).`, 502);
  const raw = await res.text();
  const manifestDigest = await sha256Hex(raw);
  // The release workflow attests the manifest (and the package) with GitHub's build provenance; 4.1 checks it here.
  await checkAttestation(manifestDigest);
  const manifest = JSON.parse(raw) as UpdateManifest;
  if (manifest.format !== 1 || manifest.version !== to || !manifest.main_module || !manifest.modules?.length || !/^[0-9a-f]{64}$/.test(manifest.package?.sha256 ?? "")) throw new UpdateError("The update manifest is not valid.", 502);
  for (const m of manifest.migrations ?? []) if (!/^\d{4}_[\w-]+\.sql$/.test(m.name) || (await sha256Hex(m.sql)) !== m.sha256) throw new UpdateError(`Migration ${m.name} does not match its checksum.`, 502);

  // The database as it is now: D1 Time Travel can restore it to this point (dashboard or wrangler).
  let bookmark: string | undefined;
  const dbId = db?.database_id ?? db?.id;
  if (dbId) bookmark = (await cf<{ bookmark?: string }>(token, `/accounts/${accountId}/d1/database/${dbId}/time_travel/bookmark`).catch(() => ({ bookmark: undefined }))).bookmark;

  const run: UpdateRun = {
    id: crypto.randomUUID(), state: "planned", from: APP_VERSION, to, accountId, script, prevVersionId, dbId, bookmark,
    packageUrl: zipAsset.browser_download_url, manifestDigest, bindings, startedAt: new Date().toISOString(), log: [], manifest,
  };
  await saveRun(run, `Plan: ${APP_VERSION} → ${to} (current version ${prevVersionId.slice(0, 8)}${bookmark ? ", database bookmark recorded" : ""})`);
  return run;
}

async function activeRun(states: RunState[]): Promise<UpdateRun> {
  const run = await readRun();
  if (!run || !states.includes(run.state)) throw new UpdateError("No update is at this step. Start again.", 409);
  return run;
}

/** Step 2: the package, streamed from GitHub to the admin (checked there). */
export async function packageResponse(): Promise<Response> {
  const run = await activeRun(["planned", "assets", "migrated"]);
  const res = await fetch(run.packageUrl, { redirect: "follow" });
  if (!res.ok || !res.body) throw new UpdateError(`Could not download the package (HTTP ${res.status}).`, 502);
  return new Response(res.body, { headers: { "Content-Type": "application/zip", "Cache-Control": "no-store", ...(res.headers.get("content-length") ? { "Content-Length": res.headers.get("content-length")! } : {}) } });
}

/** Step 3a: which static files Cloudflare still needs. */
export async function assetsSession(token: string): Promise<{ jwt: string; buckets: string[][] }> {
  const run = await activeRun(["planned", "assets"]);
  const manifest = Object.fromEntries(Object.entries(run.manifest.assets).map(([path, a]) => [path, { hash: a.hash, size: a.size }]));
  const r = await cf<{ jwt: string; buckets?: string[][] }>(token, `/accounts/${run.accountId}/workers/scripts/${run.script}/assets-upload-session`, { method: "POST", body: JSON.stringify({ manifest }) });
  run.state = "assets";
  await saveRun(run, `Static files: ${(r.buckets ?? []).flat().length} of ${Object.keys(manifest).length} to upload`);
  return { jwt: r.jwt, buckets: r.buckets ?? [] };
}

/** Step 3b: one batch of static files, forwarded as it is (authorised by the upload session's own token). */
export async function forwardAssetUpload(req: Request): Promise<Response> {
  const run = await activeRun(["assets"]);
  const jwt = req.headers.get("x-ep-upload-jwt") ?? "";
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(jwt)) throw new UpdateError("Missing upload session.", 400);
  const hash = req.headers.get("x-ep-asset-hash");
  if (hash !== null && !/^[0-9a-f]{32}$/.test(hash)) throw new UpdateError("Bad asset hash.", 400);
  const url = `${CF()}/accounts/${run.accountId}/workers/assets/upload${hash ? `/${hash}` : "?base64=true"}`;
  const res = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${jwt}`, "Content-Type": req.headers.get("content-type") ?? "application/octet-stream" }, body: req.body, duplex: "half" } as RequestInit);
  return new Response(await res.text(), { status: res.status, headers: { "Content-Type": "application/json" } });
}

/** Splits a migration into statements (quotes, comments and trigger bodies respected). */
export function splitSql(sql: string): string[] {
  const out: string[] = [];
  let cur = "", i = 0, depth = 0;
  while (i < sql.length) {
    const c = sql[i], two = sql.slice(i, i + 2);
    if (two === "--") { const e = sql.indexOf("\n", i); i = e < 0 ? sql.length : e + 1; cur += " "; continue; }
    if (two === "/*") { const e = sql.indexOf("*/", i + 2); i = e < 0 ? sql.length : e + 2; cur += " "; continue; }
    if (c === "'" || c === '"' || c === "`" || c === "[") {
      const close = c === "[" ? "]" : c;
      let j = i + 1;
      while (j < sql.length) { if (sql[j] === close) { if (close !== "]" && sql[j + 1] === close) { j += 2; continue; } break; } j++; }
      cur += sql.slice(i, j + 1); i = j + 1; continue;
    }
    const word = /^[A-Za-z_]+/.exec(sql.slice(i))?.[0];
    if (word && (i === 0 || !/[\w$]/.test(sql[i - 1]))) {
      const w = word.toUpperCase();
      if (w === "BEGIN" && /CREATE\s+(TEMP\w*\s+)?TRIGGER/i.test(cur)) depth++;
      else if (w === "END" && depth > 0) depth--;
      cur += word; i += word.length; continue;
    }
    if (c === ";" && depth === 0) { if (cur.trim()) out.push(cur.trim()); cur = ""; i++; continue; }
    cur += c; i++;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

type D1 = { prepare: (q: string) => { bind: (...v: unknown[]) => unknown; all: () => Promise<{ results: Record<string, unknown>[] }> }; batch: (s: unknown[]) => Promise<unknown> };
async function appDb(): Promise<D1> {
  const { getCloudflareContext } = await import("@opennextjs/cloudflare");
  const db = (getCloudflareContext().env as Record<string, unknown>).APP_DB as D1 | undefined;
  if (!db) throw new UpdateError("The database binding APP_DB is not available.", 500);
  return db;
}

/** Step 4: the release's migrations that this database has not had yet, each in one transaction. */
export async function applyMigrations(): Promise<string[]> {
  const run = await activeRun(["assets", "migrated"]);
  const db = await appDb();
  await db.batch([db.prepare("CREATE TABLE IF NOT EXISTS d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)")]);
  const done = new Set((await db.prepare("SELECT name FROM d1_migrations").all()).results.map((r) => String(r.name)));
  const applied: string[] = [];
  for (const m of run.manifest.migrations) {
    if (done.has(m.name)) continue;
    const statements = splitSql(m.sql).map((s) => db.prepare(s));
    await db.batch([...statements, (db.prepare("INSERT INTO d1_migrations (name) VALUES (?)").bind(m.name) as unknown)]);
    applied.push(m.name);
  }
  run.state = "migrated";
  await saveRun(run, applied.length ? `Database: applied ${applied.join(", ")}` : "Database: already up to date");
  return applied;
}

/** Step 5: the new version, forwarded as it is (multipart: metadata + modules, built and checked by the admin). */
export async function forwardVersionUpload(token: string, req: Request): Promise<{ id: string; number?: number }> {
  const run = await activeRun(["migrated"]);
  const type = req.headers.get("content-type") ?? "";
  if (!type.startsWith("multipart/form-data")) throw new UpdateError("Expected the version as multipart/form-data.", 400);
  const v = await cf<{ id: string; number?: number }>(token, `/accounts/${run.accountId}/workers/scripts/${run.script}/versions`, { method: "POST", headers: { "Content-Type": type }, body: req.body, duplex: "half" } as RequestInit);
  if (!v?.id) throw new UpdateError("Cloudflare did not return the new version.");
  run.newVersionId = v.id;
  run.state = "uploaded";
  await saveRun(run, `New version uploaded: ${v.id.slice(0, 8)}`);
  return v;
}

async function deploy(token: string, run: UpdateRun, versions: { version_id: string; percentage: number }[], message: string) {
  await cf(token, `/accounts/${run.accountId}/workers/scripts/${run.script}/deployments`, { method: "POST", body: JSON.stringify({ strategy: "percentage", versions, annotations: { "workers/message": message.slice(0, 100) } }) });
}

/** Step 6: the new version at 0 %, reachable only with the version override header. */
export async function trialDeploy(token: string): Promise<UpdateRun> {
  const run = await activeRun(["uploaded"]);
  await deploy(token, run, [{ version_id: run.prevVersionId, percentage: 100 }, { version_id: run.newVersionId!, percentage: 0 }], `EdgePress ${run.to}: trial (0 %)`);
  run.state = "trial";
  await saveRun(run, "New version deployed at 0 % for checks");
  return run;
}

/** Step 7: the new version for everyone. */
export async function fullDeploy(token: string): Promise<UpdateRun> {
  const run = await activeRun(["trial"]);
  await deploy(token, run, [{ version_id: run.newVersionId!, percentage: 100 }], `EdgePress ${run.to} (one-click update)`);
  run.state = "live";
  await saveRun(run, `EdgePress ${run.to} is live`);
  return run;
}

const MANUAL = (run: UpdateRun) => `Put it back by hand: Cloudflare › Workers & Pages › ${run.script} › Deployments › the version before ${run.to} › Rollback.`;

/** A failed check: the previous version back at 100 %. 4.1: if that fails too, the run is "failed" and the error
 *  says so (with what to do by hand), instead of reporting that the previous version is serving. */
export async function abortUpdate(token: string, reason: string): Promise<UpdateRun> {
  const run = await readRun();
  if (!run) throw new UpdateError("No update to stop.", 409);
  if (FINAL.has(run.state) && run.state !== "live") return run;
  if (run.state === "trial" || run.state === "live" || run.state === "uploaded") {
    try { await deploy(token, run, [{ version_id: run.prevVersionId, percentage: 100 }], `EdgePress ${run.from}: update stopped`); }
    catch (e) {
      run.state = "failed";
      run.problem = `Could not put EdgePress ${run.from} back: ${e instanceof Error ? e.message : String(e)}`;
      await saveRun(run, `Stopped: ${reason.slice(0, 300)}. ${run.problem}`);
      throw new UpdateError(`${run.problem}. ${MANUAL(run)}`, 502);
    }
  }
  run.state = "aborted";
  await saveRun(run, `Stopped: ${reason.slice(0, 300)}. The previous version is serving.`);
  return run;
}

/** Undo a finished update: the previous version back at 100 %. */
export async function rollbackUpdate(token: string): Promise<UpdateRun> {
  const run = await readRun();
  if (!run || run.state !== "live") throw new UpdateError("There is no finished update to undo.", 409);
  try { await deploy(token, run, [{ version_id: run.prevVersionId, percentage: 100 }], `EdgePress ${run.from}: rolled back from ${run.to}`); }
  catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await saveRun(run, `Undo failed: ${msg.slice(0, 300)}`);
    throw new UpdateError(`Could not put EdgePress ${run.from} back: ${msg}. ${MANUAL(run)}`, 502);
  }
  run.state = "rolled-back";
  await saveRun(run, `Rolled back to EdgePress ${run.from}`);
  return run;
}

/**
 * 4.1: after an update was stopped or undone, put the database back to the bookmark taken before it (D1 Time
 * Travel). Everything saved since then is discarded (bookings, forms, edits), so the admin asks first and shows
 * since when. Needs D1 Edit on the token. The Worker version is not changed.
 */
export async function restoreDatabase(token: string, runId: string): Promise<UpdateRun> {
  const run = await readRun();
  if (!run || run.id !== runId) throw new UpdateError("That update is no longer the last one.", 409);
  if (!["aborted", "rolled-back", "failed"].includes(run.state)) throw new UpdateError("Stop or undo the update first: the database is put back only behind the previous version.", 409);
  if (!run.dbId || !run.bookmark) throw new UpdateError("No database bookmark was recorded before this update.", 409);
  if (run.dbRestoredAt) throw new UpdateError("The database was already put back.", 409);
  await cf(token, `/accounts/${run.accountId}/d1/database/${run.dbId}/time_travel/restore?bookmark=${encodeURIComponent(run.bookmark)}`, { method: "POST" });
  run.dbRestoredAt = new Date().toISOString();
  await saveRun(run, `Database put back to how it was at ${run.startedAt}`);
  return run;
}
