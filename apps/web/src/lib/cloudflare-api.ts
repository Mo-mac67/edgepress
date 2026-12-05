import "server-only";
import { readJsonDoc, writeJsonDoc, atomicUpdate } from "@/lib/storage";

/* Cloudflare API access for the admin, with two separate tokens the owner creates in their Cloudflare profile:
   - domain:    Zone Read + DNS Edit + Workers Routes Edit + Workers Scripts Edit, MUST expire within 24 hours.
                Used only to connect / roll back a domain. Removed automatically once expired.
   - analytics: read-only (Account Analytics Read + Zone Analytics Read + Zone Read). Kept, encrypted at rest.
   Tokens live in the private, encrypted document cloudflare-tokens.json and never reach the browser. */

const API = "https://api.cloudflare.com/client/v4";
const TOKENS = "cloudflare-tokens.json";
const BACKUPS = "cloudflare-dns-backups.json";
const DAY_MS = 24 * 60 * 60 * 1000;

export type Purpose = "domain" | "analytics";
type StoredToken = { token: string; expiresOn?: string; savedAt: string };
type Tokens = Partial<Record<Purpose, StoredToken>>;
type CfResult<T> = { success: boolean; result: T; errors?: { code: number; message: string }[]; result_info?: { total_count?: number } };

export class CloudflareError extends Error {}

async function cf<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(API + path, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) }, signal: AbortSignal.timeout(15000) });
  const body = (await res.json().catch(() => null)) as CfResult<T> | null;
  if (!res.ok || !body?.success) throw new CloudflareError(body?.errors?.map((e) => `${e.message} (${e.code})`).join("; ") || `Cloudflare API error ${res.status}`);
  return body.result;
}

export const workerName = () => process.env.EDGEPRESS_WORKER_NAME?.trim() || "";

/** Checks a token with Cloudflare. The domain token must expire within 24 hours; anything else is refused. */
export async function saveToken(purpose: Purpose, token: string): Promise<{ expiresOn?: string }> {
  const clean = token.trim();
  if (!/^[A-Za-z0-9_-]{30,200}$/.test(clean)) throw new CloudflareError("That does not look like a Cloudflare API token.");
  const info = await cf<{ id: string; status: string; expires_on?: string }>(clean, "/user/tokens/verify");
  if (info.status !== "active") throw new CloudflareError("This token is not active.");
  if (purpose === "domain") {
    const exp = info.expires_on ? Date.parse(info.expires_on) : NaN;
    if (!Number.isFinite(exp)) throw new CloudflareError("Refused: this token never expires. Create it with an end date no more than 24 hours away.");
    if (exp - Date.now() > DAY_MS + 10 * 60 * 1000) throw new CloudflareError("Refused: this token is valid for more than 24 hours. Set its end date to today or tomorrow.");
  }
  await atomicUpdate<Tokens, null>(TOKENS, {}, (t) => ({ next: { ...t, [purpose]: { token: clean, expiresOn: info.expires_on, savedAt: new Date().toISOString() } }, result: null }));
  return { expiresOn: info.expires_on };
}

export async function forgetToken(purpose: Purpose): Promise<void> {
  await atomicUpdate<Tokens, null>(TOKENS, {}, (t) => { const next = { ...t }; delete next[purpose]; return { next, result: null }; });
}

/** The stored token, or null. An expired domain token is deleted on read. */
export async function getToken(purpose: Purpose): Promise<StoredToken | null> {
  const t = (await readJsonDoc<Tokens>(TOKENS, {}))[purpose];
  if (!t) return null;
  if (t.expiresOn && Date.parse(t.expiresOn) <= Date.now()) { await forgetToken(purpose); return null; }
  return t;
}

export async function tokenStatus(): Promise<Record<Purpose, { expiresOn?: string; savedAt: string } | null>> {
  const [d, a] = await Promise.all([getToken("domain"), getToken("analytics")]);
  return { domain: d && { expiresOn: d.expiresOn, savedAt: d.savedAt }, analytics: a && { savedAt: a.savedAt } };
}

async function need(purpose: Purpose): Promise<string> {
  const t = await getToken(purpose);
  if (!t) throw new CloudflareError(purpose === "domain" ? "Add a 24-hour domain token first." : "Connect Cloudflare analytics first.");
  return t.token;
}

type Zone = { id: string; name: string; status: string; account: { id: string; name: string }; plan?: { name: string }; name_servers?: string[] };
type DnsRecord = { id: string; type: string; name: string; content: string; proxied?: boolean; ttl: number; priority?: number; comment?: string };

export function cleanHostname(value: string): string {
  const h = value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/?#].*$/, "").replace(/\.$/, "");
  if (!/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(h)) throw new CloudflareError("Enter a domain like www.example.com or shop.example.com.");
  return h;
}

async function zoneFor(token: string, hostname: string): Promise<Zone> {
  const parts = hostname.split(".");
  for (let i = 0; i < parts.length - 1; i++) {
    const zones = await cf<Zone[]>(token, `/zones?name=${encodeURIComponent(parts.slice(i).join("."))}`);
    if (zones[0]) return zones[0];
  }
  throw new CloudflareError(`No Cloudflare zone for ${hostname} is reachable with this token. The domain's DNS must be on Cloudflare (change the nameservers at your registrar first).`);
}

/** What connecting would change: only A/AAAA/CNAME records on this exact name. Email (MX/TXT) is never touched. */
export async function checkDomain(hostname: string) {
  const token = await need("domain");
  const host = cleanHostname(hostname);
  const zone = await zoneFor(token, host);
  const records = await cf<DnsRecord[]>(token, `/zones/${zone.id}/dns_records?name=${encodeURIComponent(host)}&per_page=100`);
  const conflicts = records.filter((r) => ["A", "AAAA", "CNAME"].includes(r.type));
  const kept = records.filter((r) => !["A", "AAAA", "CNAME"].includes(r.type));
  return { hostname: host, zone: { name: zone.name, status: zone.status, plan: zone.plan?.name }, apex: host === zone.name, conflicts, kept, worker: workerName() };
}

type Backup = { hostname: string; zoneId: string; accountId: string; records: DnsRecord[]; previousSiteUrl?: string; domainId?: string; at: string };

export async function connectDomain(hostname: string, replace: boolean) {
  const token = await need("domain");
  const name = workerName();
  if (!name) throw new CloudflareError("This site's Worker name is unknown (EDGEPRESS_WORKER_NAME). Update EdgePress, then try again.");
  const host = cleanHostname(hostname);
  const zone = await zoneFor(token, host);
  const records = await cf<DnsRecord[]>(token, `/zones/${zone.id}/dns_records?name=${encodeURIComponent(host)}&per_page=100`);
  const conflicts = records.filter((r) => ["A", "AAAA", "CNAME"].includes(r.type));
  if (conflicts.length && !replace) throw new CloudflareError(`${host} already points somewhere (${conflicts.map((r) => r.type).join(", ")}). Confirm replacing it; a backup is kept for one-click restore.`);
  // 1. Back up every record on this name (all types) before changing anything.
  const backup: Backup = { hostname: host, zoneId: zone.id, accountId: zone.account.id, records, previousSiteUrl: process.env.SITE_URL, at: new Date().toISOString() };
  await atomicUpdate<Backup[], null>(BACKUPS, [], (list) => ({ next: [backup, ...list.filter((b) => b.hostname !== host)].slice(0, 20), result: null }));
  // 2. Remove only the A/AAAA/CNAME records on this exact name (MX, TXT and every other name stay as they are).
  //    Every removed record is tracked; any failure from here on puts the removed records back.
  const removed: DnsRecord[] = [];
  const undo = async () => {
    for (const r of removed) await cf(token, `/zones/${zone.id}/dns_records`, { method: "POST", body: JSON.stringify({ type: r.type, name: r.name, content: r.content, proxied: r.proxied, ttl: r.ttl, comment: r.comment }) }).catch(() => {});
  };
  try {
    for (const r of conflicts) { await cf(token, `/zones/${zone.id}/dns_records/${r.id}`, { method: "DELETE" }); removed.push(r); }
    // 3. Attach the Worker; Cloudflare creates the DNS record and the certificate.
    const domain = await cf<{ id: string }>(token, `/accounts/${zone.account.id}/workers/domains`, { method: "PUT", body: JSON.stringify({ hostname: host, service: name, zone_id: zone.id, environment: "production" }) });
    // 4. Verify the attachment before reporting success.
    const attached = await cf<{ hostname: string; service: string }[]>(token, `/accounts/${zone.account.id}/workers/domains?hostname=${encodeURIComponent(host)}`);
    if (!attached.some((d) => d.hostname === host && d.service === name)) throw new CloudflareError("Cloudflare did not confirm the new address; the previous records were restored.");
    await atomicUpdate<Backup[], null>(BACKUPS, [], (list) => ({ next: list.map((b) => (b.hostname === host ? { ...b, domainId: domain.id } : b)), result: null }));
  } catch (e) {
    await undo();
    throw e;
  }
  // 5. Make it the site's main address (canonical links, sitemap, emails). Reported separately if it fails.
  let siteUrlUpdated = true;
  try { await setSecret(token, zone.account.id, name, "SITE_URL", `https://${host}`); } catch { siteUrlUpdated = false; }
  return { hostname: host, replaced: conflicts.length, siteUrlUpdated };
}

async function restoreRecords(token: string, b: Backup) {
  for (const r of b.records.filter((x) => ["A", "AAAA", "CNAME"].includes(x.type))) {
    await cf(token, `/zones/${b.zoneId}/dns_records`, { method: "POST", body: JSON.stringify({ type: r.type, name: r.name, content: r.content, proxied: r.proxied, ttl: r.ttl, comment: r.comment }) });
  }
}

/** Undo: detach the Worker from the name and put the backed-up records back. */
export async function rollbackDomain(hostname: string) {
  const token = await need("domain");
  const host = cleanHostname(hostname);
  const b = (await readJsonDoc<Backup[]>(BACKUPS, [])).find((x) => x.hostname === host);
  if (!b) throw new CloudflareError(`No backup for ${host}.`);
  const attached = await cf<{ id: string; hostname: string }[]>(token, `/accounts/${b.accountId}/workers/domains?hostname=${encodeURIComponent(host)}`).catch(() => []);
  for (const d of attached.filter((d) => d.hostname === host)) await cf(token, `/accounts/${b.accountId}/workers/domains/${d.id}`, { method: "DELETE" });
  // The Workers domain removal deletes its own record; restore what was there before.
  await restoreRecords(token, b);
  if (b.previousSiteUrl && workerName()) await setSecret(token, b.accountId, workerName(), "SITE_URL", b.previousSiteUrl).catch(() => {});
  await atomicUpdate<Backup[], null>(BACKUPS, [], (list) => ({ next: list.filter((x) => x.hostname !== host), result: null }));
  return { hostname: host, restored: b.records.filter((x) => ["A", "AAAA", "CNAME"].includes(x.type)).length };
}

async function setSecret(token: string, accountId: string, script: string, name: string, text: string) {
  await cf(token, `/accounts/${accountId}/workers/scripts/${encodeURIComponent(script)}/secrets`, { method: "PUT", body: JSON.stringify({ name, text, type: "secret_text" }) });
}

export async function domainBackups(): Promise<{ hostname: string; at: string; records: number }[]> {
  return (await readJsonDoc<Backup[]>(BACKUPS, [])).map((b) => ({ hostname: b.hostname, at: b.at, records: b.records.length }));
}

/* ── Analytics (read-only token) ── */

async function gql<T>(token: string, query: string, variables: Record<string, unknown>): Promise<T> {
  const res = await fetch(API + "/graphql", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(15000) });
  const body = (await res.json().catch(() => null)) as { data?: T; errors?: { message: string }[] } | null;
  if (!res.ok || body?.errors?.length || !body?.data) throw new CloudflareError(body?.errors?.map((e) => e.message).join("; ") || `Cloudflare analytics error ${res.status}`);
  return body.data;
}

export type CloudflareOverview = {
  zone: null | { name: string; status: string; plan?: string; nameServers?: string[]; ssl?: string; dnsRecords?: number };
  traffic: null | { days: { date: string; requests: number; pageViews: number; uniques: number; bytes: number; cachedBytes: number; threats: number }[]; countries: { country: string; requests: number }[] };
  worker: null | { days: { date: string; requests: number; errors: number; subrequests: number }[]; cpuP50?: number; cpuP99?: number };
  notes: string[];
};

export async function cloudflareOverview(hostname: string, days: number): Promise<CloudflareOverview> {
  const token = await need("analytics");
  const notes: string[] = [];
  const since = new Date(Date.now() - days * DAY_MS).toISOString().slice(0, 10);
  const out: CloudflareOverview = { zone: null, traffic: null, worker: null, notes };
  let accountId = "";
  let zoneId = "";
  if (!hostname.endsWith(".workers.dev") && !/^localhost|^127\./.test(hostname)) {
    try {
      const zone = await zoneFor(token, cleanHostname(hostname));
      zoneId = zone.id; accountId = zone.account.id;
      const ssl = await cf<{ value: string }>(token, `/zones/${zone.id}/settings/ssl`).catch(() => null);
      const dns = await fetch(`${API}/zones/${zone.id}/dns_records?per_page=1`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json() as Promise<CfResult<unknown>>).catch(() => null);
      out.zone = { name: zone.name, status: zone.status, plan: zone.plan?.name, nameServers: zone.name_servers, ssl: ssl?.value, dnsRecords: dns?.result_info?.total_count };
    } catch (e) { notes.push(e instanceof Error ? e.message : "Zone details unavailable."); }
  } else notes.push("Domain traffic, security and DNS appear once the site runs on your own domain; the Worker metrics below cover workers.dev.");
  if (zoneId) {
    try {
      const d = await gql<{ viewer: { zones: { httpRequests1dGroups: { dimensions: { date: string }; sum: { requests: number; pageViews: number; bytes: number; cachedBytes: number; threats: number; countryMap: { clientCountryName: string; requests: number }[] }; uniq: { uniques: number } }[] }[] } }>(token,
        `query($zone: String!, $since: Date!) { viewer { zones(filter: { zoneTag: $zone }) { httpRequests1dGroups(limit: 92, orderBy: [date_ASC], filter: { date_geq: $since }) { dimensions { date } sum { requests pageViews bytes cachedBytes threats countryMap { clientCountryName requests } } uniq { uniques } } } } }`,
        { zone: zoneId, since });
      const groups = d.viewer.zones[0]?.httpRequests1dGroups ?? [];
      const countries = new Map<string, number>();
      for (const g of groups) for (const c of g.sum.countryMap ?? []) countries.set(c.clientCountryName, (countries.get(c.clientCountryName) ?? 0) + c.requests);
      out.traffic = {
        days: groups.map((g) => ({ date: g.dimensions.date, requests: g.sum.requests, pageViews: g.sum.pageViews, uniques: g.uniq.uniques, bytes: g.sum.bytes, cachedBytes: g.sum.cachedBytes, threats: g.sum.threats })),
        countries: [...countries].map(([country, requests]) => ({ country, requests })).sort((a, b) => b.requests - a.requests).slice(0, 10),
      };
    } catch (e) { notes.push("Traffic: " + (e instanceof Error ? e.message : "unavailable")); }
  }
  const script = workerName();
  if (script) {
    try {
      if (!accountId) accountId = (await cf<{ id: string }[]>(token, "/accounts?per_page=5"))[0]?.id ?? "";
      if (accountId) {
        const d = await gql<{ viewer: { accounts: { workersInvocationsAdaptive: { dimensions: { date: string }; sum: { requests: number; errors: number; subrequests: number }; quantiles: { cpuTimeP50: number; cpuTimeP99: number } }[] }[] } }>(token,
          `query($acc: String!, $script: String!, $since: Date!) { viewer { accounts(filter: { accountTag: $acc }) { workersInvocationsAdaptive(limit: 200, orderBy: [date_ASC], filter: { scriptName: $script, date_geq: $since }) { dimensions { date } sum { requests errors subrequests } quantiles { cpuTimeP50 cpuTimeP99 } } } } }`,
          { acc: accountId, script, since });
        const rows = d.viewer.accounts[0]?.workersInvocationsAdaptive ?? [];
        const byDay = new Map<string, { requests: number; errors: number; subrequests: number }>();
        for (const r of rows) { const x = byDay.get(r.dimensions.date) ?? { requests: 0, errors: 0, subrequests: 0 }; x.requests += r.sum.requests; x.errors += r.sum.errors; x.subrequests += r.sum.subrequests; byDay.set(r.dimensions.date, x); }
        const p50 = rows.map((r) => r.quantiles.cpuTimeP50).filter(Number.isFinite);
        const p99 = rows.map((r) => r.quantiles.cpuTimeP99).filter(Number.isFinite);
        out.worker = { days: [...byDay].map(([date, v]) => ({ date, ...v })), cpuP50: p50.length ? Math.max(...p50) : undefined, cpuP99: p99.length ? Math.max(...p99) : undefined };
      }
    } catch (e) { notes.push("Worker metrics: " + (e instanceof Error ? e.message : "unavailable")); }
  } else notes.push("Worker metrics need EDGEPRESS_WORKER_NAME (set automatically by installs from 3.1).");
  return out;
}

export async function cachedOverview(hostname: string, days: number): Promise<CloudflareOverview & { cachedAt: string }> {
  const key = "cloudflare-analytics-cache.json";
  const cache = await readJsonDoc<{ at: string; host: string; days: number; data: CloudflareOverview } | null>(key, null);
  if (cache && cache.host === hostname && cache.days === days && Date.now() - Date.parse(cache.at) < 5 * 60 * 1000) return { ...cache.data, cachedAt: cache.at };
  const data = await cloudflareOverview(hostname, days);
  const at = new Date().toISOString();
  await writeJsonDoc(key, { at, host: hostname, days, data });
  return { ...data, cachedAt: at };
}
