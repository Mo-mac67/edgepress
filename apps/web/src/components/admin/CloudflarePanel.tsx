"use client";

import { useCallback, useEffect, useState } from "react";
import { UpdateFromAdmin } from "./UpdateFromAdmin";
import { Icon } from "./AdminIcon";
import { useAdminUI } from "./ui";
import { useT } from "./i18n";
import { fetchWithReauth } from "./reauth-client";
import { BarList, TimeBars } from "@/components/charts";
import type { CloudflareOverview } from "@/lib/cloudflare-api";

type Status = { worker: string; siteUrl: string | null; tokens: { domain: { expiresOn?: string } | null; analytics: { savedAt: string } | null }; backups: { hostname: string; at: string; records: number }[]; overview?: CloudflareOverview & { cachedAt: string } };

async function api(body: object, ui?: ReturnType<typeof useAdminUI>) {
  const init: RequestInit = { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  const r = ui ? await fetchWithReauth(ui, "/api/admin/cloudflare", init) : await fetch("/api/admin/cloudflare", init);
  return { ok: r.ok, data: (await r.json().catch(() => ({}))) as Record<string, unknown> };
}
const num = (n?: number) => (n ?? 0).toLocaleString();
const bytes = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} KB`);

/* Token creation links open Cloudflare's "Create token" page; the owner picks the permissions listed beside the
   link and, for the domain token, an end date no more than 24 hours away (anything longer is refused). */
const TOKEN_PAGE = "https://dash.cloudflare.com/profile/api-tokens";

function TokenBox({ purpose, saved, onSaved }: { purpose: "domain" | "analytics"; saved: boolean; onSaved: () => void }) {
  const ui = useAdminUI();
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const perms = purpose === "domain"
    ? ["Zone › Zone › Read", "Zone › DNS › Edit", "Zone › Workers Routes › Edit", "Account › Workers Scripts › Edit"]
    : ["Account › Account Analytics › Read", "Zone › Analytics › Read", "Zone › Zone › Read", "Account › Workers Scripts › Read"];
  async function save() {
    setBusy(true);
    const r = await api({ action: "save-token", purpose, token });
    setBusy(false);
    if (r.ok) { setToken(""); ui.toast(purpose === "domain" ? `Token accepted, valid until ${new Date(String(r.data.expiresOn)).toLocaleString()}` : "Analytics connected", "success"); onSaved(); }
    else ui.toast(String(r.data.error ?? "Token refused"), "error");
  }
  async function forget() {
    await api({ action: "forget-token", purpose });
    ui.toast("Token removed from this site", "success");
    onSaved();
  }
  if (saved) return <button type="button" className="btn-secondary" onClick={forget}><Icon name="trash" size={16} />Remove token</button>;
  return (
    <div className="az-token">
      <ol>
        <li>Open <a href={TOKEN_PAGE} target="_blank" rel="noopener noreferrer">Cloudflare › My Profile › API Tokens</a> and choose <b>Create Custom Token</b>.</li>
        <li>Add these permissions: {perms.map((p) => <code key={p}>{p}</code>)}</li>
        {purpose === "domain" ? <li>Under <b>TTL</b>, set the <b>end date to today or tomorrow</b> (at most 24 hours). Tokens without an end date are refused.</li> : <li>No end date needed: this token can only read statistics.</li>}
        <li>Create the token and paste it here. It is stored encrypted on your site and never shown again.</li>
      </ol>
      <div className="az-row">
        <input className="field" type="password" autoComplete="off" placeholder="Paste the Cloudflare API token" value={token} onChange={(e) => setToken(e.target.value)} />
        <button type="button" className="btn-primary" disabled={busy || token.trim().length < 30} onClick={save}>{busy ? "Checking…" : "Verify and save"}</button>
      </div>
    </div>
  );
}

export function CloudflarePanel() {
  const t = useT();
  const [tab, setTab] = useState<"analytics" | "domain">("analytics");
  const [status, setStatus] = useState<Status | null>(null);
  const [days, setDays] = useState(7);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async (withAnalytics: boolean) => {
    await Promise.resolve(); // never set state synchronously inside the calling effect
    setLoading(true); setError("");
    const r = await fetch(`/api/admin/cloudflare${withAnalytics ? `?analytics=${days}` : ""}`, { cache: "no-store" });
    const d = await r.json().catch(() => ({}));
    setLoading(false);
    if (r.ok) setStatus(d); else setError(d.error || "Could not reach Cloudflare");
  }, [days]);
  useEffect(() => { const id = setTimeout(() => void load(false), 0); return () => clearTimeout(id); }, [load]);
  useEffect(() => { if (!(status?.tokens.analytics && tab === "analytics" && !status.overview)) return; const id = setTimeout(() => void load(true), 0); return () => clearTimeout(id); }, [status, tab, load]);

  return (
    <div className="az-stack">
      <div className="az-pivot" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "analytics"} onClick={() => setTab("analytics")}>{t("Analytics")}</button>
        <button type="button" role="tab" aria-selected={tab === "domain"} onClick={() => setTab("domain")}>{t("Domain")}</button>
      </div>
      {error && <p className="az-msg az-msg-error"><Icon name="error" size={16} />{error}</p>}
      {tab === "analytics" ? (
        !status ? <p className="az-empty">Loading…</p> : !status.tokens.analytics ? (
          <section className="az-section"><h2>Connect Cloudflare analytics</h2><p className="az-sub">See visits, countries, bandwidth, cache, threats, DNS and your Worker&apos;s requests, errors and CPU time here, straight from Cloudflare. Uses a read-only token.</p><TokenBox purpose="analytics" saved={false} onSaved={() => load(true)} /></section>
        ) : (
          <Analytics data={status.overview} days={days} setDays={(d) => { setDays(d); setStatus((s) => s && { ...s, overview: undefined }); }} loading={loading} refresh={() => load(true)} onForget={() => load(false)} />
        )
      ) : status ? <DomainTab status={status} reload={() => load(false)} /> : null}
    </div>
  );
}

function Analytics({ data, days, setDays, loading, refresh, onForget }: { data?: CloudflareOverview & { cachedAt: string }; days: number; setDays: (d: number) => void; loading: boolean; refresh: () => void; onForget: () => void }) {
  const tr = data?.traffic;
  const sum = (k: "requests" | "pageViews" | "uniques" | "bytes" | "cachedBytes" | "threats") => tr?.days.reduce((n, d) => n + d[k], 0) ?? 0;
  const w = data?.worker;
  const wsum = (k: "requests" | "errors" | "subrequests") => w?.days.reduce((n, d) => n + d[k], 0) ?? 0;
  return (
    <>
      <div className="az-cmdbar az-cmdbar-inline">
        <label className="az-cmd-select"><Icon name="calendar" size={16} />
          <select value={days} onChange={(e) => setDays(Number(e.target.value))}>{[1, 7, 30].map((d) => <option key={d} value={d}>{d === 1 ? "Last 24 hours" : `Last ${d} days`}</option>)}</select>
        </label>
        <button type="button" onClick={refresh}><Icon name="refresh" size={16} />{loading ? "Loading…" : "Refresh"}</button>
        <span className="az-grow" />
        {data && <span className="az-busy">Updated {new Date(data.cachedAt).toLocaleTimeString()}</span>}
        <TokenBox purpose="analytics" saved onSaved={onForget} />
      </div>
      {!data ? <p className="az-empty">{loading ? "Reading from Cloudflare…" : "No data yet."}</p> : (
        <>
          {data.notes.map((n) => <p key={n} className="az-msg az-msg-info"><Icon name="info" size={16} />{n}</p>)}
          {data.zone && (
            <section className="az-essentials"><dl>
              <div><dt>Domain</dt><dd>{data.zone.name}</dd></div>
              <div><dt>Status</dt><dd><span className={`az-state ${data.zone.status === "active" ? "az-ok" : "az-bad"}`}>{data.zone.status}</span></dd></div>
              <div><dt>Plan</dt><dd>{data.zone.plan ?? "—"}</dd></div>
              <div><dt>SSL/TLS mode</dt><dd>{data.zone.ssl ?? "—"}</dd></div>
              <div><dt>DNS records</dt><dd>{data.zone.dnsRecords ?? "—"}</dd></div>
              <div><dt>Nameservers</dt><dd>{data.zone.nameServers?.join(", ") ?? "—"}</dd></div>
            </dl></section>
          )}
          {tr && (
            <>
              <div className="az-kpis">
                {[["Unique visitors", num(sum("uniques"))], ["Requests", num(sum("requests"))], ["Page views", num(sum("pageViews"))], ["Bandwidth", bytes(sum("bytes"))], ["Served from cache", `${sum("bytes") ? Math.round((100 * sum("cachedBytes")) / sum("bytes")) : 0}%`], ["Threats blocked", num(sum("threats"))]].map(([l, v]) => (
                  <div key={l} className="card az-kpi"><p>{l}</p><b>{v}</b></div>
                ))}
              </div>
              <div className="az-two">
                <div className="card az-card"><h3>Requests per day</h3><TimeBars items={tr.days.map((d) => ({ label: d.date.slice(5), value: d.requests }))} /></div>
                <div className="card az-card"><h3>Top countries</h3><BarList items={tr.countries.map((c) => ({ label: c.country, value: c.requests, valueLabel: num(c.requests) }))} /></div>
              </div>
            </>
          )}
          {w && (
            <>
              <div className="az-kpis">
                {[["Worker requests", num(wsum("requests"))], ["Errors", num(wsum("errors"))], ["Subrequests", num(wsum("subrequests"))], ["CPU time p50", w.cpuP50 != null ? `${(w.cpuP50 / 1000).toFixed(1)} ms` : "—"], ["CPU time p99", w.cpuP99 != null ? `${(w.cpuP99 / 1000).toFixed(1)} ms` : "—"]].map(([l, v]) => (
                  <div key={l} className="card az-kpi"><p>{l}</p><b>{v}</b></div>
                ))}
              </div>
              <div className="card az-card"><h3>Worker requests per day</h3><TimeBars items={w.days.map((d) => ({ label: d.date.slice(5), value: d.requests }))} /></div>
            </>
          )}
        </>
      )}
    </>
  );
}

function DomainTab({ status, reload }: { status: Status; reload: () => void }) {
  const ui = useAdminUI();
  const [host, setHost] = useState("");
  const [check, setCheck] = useState<{ hostname: string; apex: boolean; zone: { name: string; status: string }; conflicts: { type: string; content: string }[]; kept: { type: string; content: string }[] } | null>(null);
  const [busy, setBusy] = useState("");
  async function run(action: string, extra: object = {}) {
    setBusy(action);
    const r = await api({ action, hostname: check?.hostname ?? host, ...extra }, ui);
    setBusy("");
    return r;
  }
  async function doCheck() { const r = await run("domain-check", { hostname: host }); if (r.ok) setCheck(r.data as never); else { setCheck(null); ui.toast(String(r.data.error), "error"); } }
  async function connect() {
    if (!check) return;
    const replace = check.conflicts.length > 0;
    if (!(await ui.confirm({ title: `Connect ${check.hostname}?`, message: replace ? `${check.hostname} currently points elsewhere (${check.conflicts.map((c) => c.type).join(", ")}). Those records are backed up and replaced; you can restore them with one click. Email (MX/TXT) and other names are not touched.` : "Cloudflare creates the DNS record and certificate. Email (MX/TXT) and other names are not touched.", confirmLabel: "Connect", danger: replace }))) return;
    const r = await run("domain-connect", { replace });
    if (r.ok) {
      ui.toast(`Connected. https://${check.hostname} is live in 1–5 minutes while the certificate is issued.`, "success");
      if (r.data.siteUrlUpdated === false) ui.toast("The address works, but the site's main URL could not be updated: add Workers Scripts › Edit to the token, or set SITE_URL in Cloudflare (Settings › Variables).", "error");
      setCheck(null); reload();
    }
    else ui.toast(String(r.data.error), "error");
  }
  async function rollback(h: string) {
    if (!(await ui.confirm({ title: `Restore ${h}?`, message: "Detaches this site from the address and puts the previous DNS records back.", confirmLabel: "Restore", danger: true }))) return;
    const r = await api({ action: "domain-rollback", hostname: h }, ui);
    if (r.ok) { ui.toast("Previous records restored", "success"); reload(); } else ui.toast(String(r.data.error), "error");
  }
  return (
    <>
      <section className="az-section">
        <h2>Move to your own domain</h2>
        <p className="az-sub">Current address: <b>{status.siteUrl ?? "—"}</b>. The domain&apos;s DNS must be on Cloudflare. Recommended: connect a test sub-address first (for example <code>new.yourdomain.com</code>), check it, then connect the main one.</p>
        {status.tokens.domain ? (
          <p className="az-msg az-msg-info"><Icon name="shield-ok" size={16} />Domain token valid until {status.tokens.domain.expiresOn ? new Date(status.tokens.domain.expiresOn).toLocaleString() : "—"}. It is deleted automatically when it expires.</p>
        ) : <TokenBox purpose="domain" saved={false} onSaved={reload} />}
        {status.tokens.domain && (
          <>
            <div className="az-row">
              <input className="field" placeholder="www.yourdomain.com" value={host} onChange={(e) => { setHost(e.target.value); setCheck(null); }} />
              <button type="button" className="btn-secondary" disabled={!host.trim() || !!busy} onClick={doCheck}>{busy === "domain-check" ? "Checking…" : "Check"}</button>
            </div>
            {check && (
              <div className="az-check-result">
                <p><b>{check.hostname}</b> in zone <b>{check.zone.name}</b> ({check.zone.status}).</p>
                {check.conflicts.length ? <p className="az-msg az-msg-warn"><Icon name="warning" size={16} />Will replace (backed up first): {check.conflicts.map((c) => `${c.type} → ${c.content}`).join(", ")}</p> : <p className="az-msg az-msg-info"><Icon name="ok" size={16} />The address is free: nothing is replaced.</p>}
                {check.kept.length > 0 && <p className="az-sub">Left untouched: {check.kept.map((c) => c.type).join(", ")}.</p>}
                <button type="button" className="btn-primary" disabled={!!busy} onClick={connect}>{busy === "domain-connect" ? "Connecting…" : `Connect ${check.hostname}`}</button>
              </div>
            )}
            <div className="az-row"><TokenBox purpose="domain" saved onSaved={reload} /></div>
          </>
        )}
      </section>
      {status.backups.length > 0 && (
        <section className="az-section">
          <h2>Connected addresses and backups</h2>
          <table className="az-table"><thead><tr><th>Address</th><th>Backed up</th><th>Records</th><th /></tr></thead>
            <tbody>{status.backups.map((b) => (
              <tr key={b.hostname}><td>{b.hostname}</td><td>{new Date(b.at).toLocaleString()}</td><td>{b.records}</td>
                <td><button type="button" className="btn-secondary" disabled={!status.tokens.domain} title={status.tokens.domain ? "" : "Add a 24-hour domain token first"} onClick={() => rollback(b.hostname)}>Restore previous records</button></td></tr>
            ))}</tbody></table>
        </section>
      )}
    </>
  );
}

export function UpdatesPanel() {
  const [info, setInfo] = useState<{ current: string; latest: string | null; url: string | null; updateAvailable: boolean; checkedAt: string; source: string | null } | null>(null);
  useEffect(() => { fetch("/api/admin/update").then(async (r) => r.ok && setInfo(await r.json())).catch(() => {}); }, []);
  if (!info) return <p className="az-empty">Loading…</p>;
  const workflow = info.source ? `${info.source}/actions/workflows/update.yml` : null;
  return (
    <div className="az-stack">
      <section className="az-essentials"><dl>
        <div><dt>Installed</dt><dd>EdgePress {info.current}</dd></div>
        <div><dt>Latest release</dt><dd>{info.latest ?? "—"} {info.url && <a href={info.url} target="_blank" rel="noopener noreferrer">What&apos;s new</a>}</dd></div>
        <div><dt>Status</dt><dd>{info.updateAvailable ? <span className="az-state az-bad">Update available</span> : <span className="az-state az-ok">Up to date</span>}</dd></div>
        <div><dt>Update method</dt><dd>{info.source ? "Automatic (your GitHub repository)" : "EdgePress toolkit"}</dd></div>
        <div><dt>Last checked</dt><dd>{new Date(info.checkedAt).toLocaleString()}</dd></div>
      </dl></section>
      {workflow ? (
        <section className="az-section">
          <h2>Automatic updates are on</h2>
          <p className="az-sub">Every day, the <b>EdgePress update</b> workflow in your repository checks for a new release. When there is one, Cloudflare builds and deploys it, runs the database migrations, checks the site&apos;s health and rolls back by itself if anything fails. Your content and settings are not changed.</p>
          <div className="az-row">
            <a className="btn-primary" href={workflow} target="_blank" rel="noopener noreferrer"><Icon name="refresh" size={16} />Update now</a>
            <a className="btn-secondary" href={workflow} target="_blank" rel="noopener noreferrer">Turn automatic updates on or off</a>
          </div>
          <p className="az-sub">On the page that opens: <b>Run workflow</b> updates now; the <b>⋯</b> menu has <b>Disable workflow</b> / <b>Enable workflow</b>.</p>
        </section>
      ) : (
        <>
        <UpdateFromAdmin latest={info.latest} updateAvailable={info.updateAvailable} />
        <section className="az-section">
          <h2>Update with the toolkit</h2>
          <p className="az-sub">This site was installed with the EdgePress toolkit. Run it on your computer and choose <b>Update</b>: it backs up the database, deploys, checks the site&apos;s health and rolls back by itself if anything fails.</p>
          <div className="ep3-code"><span>Windows (PowerShell)</span><code>irm https://github.com/Mo-mac67/edgepress/releases/latest/download/edgepress.ps1 | iex</code></div>
          <div className="ep3-code"><span>macOS / Linux</span><code>curl -fsSL https://github.com/Mo-mac67/edgepress/releases/latest/download/install.sh | bash</code></div>
        </section>
        </>
      )}
    </div>
  );
}
