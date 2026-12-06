"use client";

import { useEffect, useState } from "react";
import { Icon } from "./AdminIcon";
import { HelpLink } from "./HelpLink";
import { useAdminUI } from "./ui";
import { runOneClickUpdate, type UpdateProgress, type UpdateStep } from "@/lib/update-client";

const t = (s: string) => s;

type RunSummary = { id: string; state: string; from: string; to: string; startedAt: string; finishedAt?: string; bookmark?: string; dbRestoredAt?: string; problem?: string; log: { at: string; msg: string }[] };
type Status = { available: boolean; reason?: string; run: RunSummary | null; history: RunSummary[] };

const STEPS: [UpdateStep, string][] = [
  ["plan", t("Checking the token, this site and the release (with its GitHub attestation)")],
  ["download", t("Downloading the update")],
  ["verify", t("Checking every file against the release checksums")],
  ["assets", t("Uploading the new static files")],
  ["migrate", t("Updating the database (only additions)")],
  ["upload", t("Uploading the new version (your settings and secrets are kept)")],
  ["trial", t("Starting it at 0 %: visitors still get the current version")],
  ["check", t("Checking the new version")],
  ["deploy", t("Switching visitors to the new version")],
  ["confirm", t("Confirming the site answers with the new version")],
];
const STATE_NAME: Record<string, string> = { live: t("Installed"), aborted: t("Stopped, previous version kept"), "rolled-back": t("Undone"), failed: t("Failed"), planned: t("Started"), assets: t("Uploading"), migrated: t("Uploading"), uploaded: t("Uploaded"), trial: t("Checking") };

/**
 * 4.0 Updates › Update from here: for sites installed with the toolkit. The owner pastes a short-lived Cloudflare
 * token for this update only; the browser does the work (see lib/update-client.ts) and the new version goes live
 * only after it answers correctly at 0 %.
 */
export function UpdateFromAdmin({ latest, updateAvailable }: { latest: string | null; updateAvailable: boolean }) {
  const ui = useAdminUI();
  const [status, setStatus] = useState<Status | null>(null);
  const [token, setToken] = useState("");
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const load = () => fetch("/api/admin/update/run").then(async (r) => r.ok && setStatus(await r.json())).catch(() => {});
  useEffect(() => { void load(); }, []);
  if (!status) return null;
  if (!status.available) return null;
  const last = status.run;

  async function update() {
    setError(""); setDone(""); setBusy(true);
    try {
      const run = await runOneClickUpdate({ token: token.trim(), onProgress: setProgress });
      setDone(`EdgePress ${run.to} ${t("is installed and live.")}`);
      setToken("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false); setProgress(null); void load();
    }
  }

  async function undo() {
    if (!last || last.state !== "live") return;
    if (!(await ui.confirm({ title: t("Undo the last update?"), message: `${t("Visitors get EdgePress")} ${last.from} ${t("again, at once. Your content is not changed.")}`, confirmLabel: t("Undo the update") }))) return;
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/admin/update/run?step=rollback", { method: "POST", headers: { "X-EP-CF-Token": token.trim() } });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || t("The update could not be undone."));
      ui.toast(`${t("Back to EdgePress")} ${last.from}`, "success");
      setToken("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false); void load();
    }
  }

  // 4.1: after an update was stopped or undone, the database can be put back too (D1 Time Travel), with a warning.
  async function restoreDb() {
    if (!last?.bookmark) return;
    const since = new Date(last.startedAt).toLocaleString();
    if (!(await ui.confirm({ title: t("Put the database back too?"), message: `${t("The database returns to how it was when the update started")} (${since}). ${t("Everything saved since then is lost: bookings, form messages, edits and new users. Usually not needed: the previous version works with the update's additions.")}`, confirmLabel: t("Put the database back"), danger: true }))) return;
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/admin/update/run?step=restore-db", { method: "POST", headers: { "X-EP-CF-Token": token.trim(), "Content-Type": "application/json" }, body: JSON.stringify({ runId: last.id }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || t("The database could not be put back."));
      ui.toast(t("The database is back to how it was before the update."), "success");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false); void load();
    }
  }
  const canRestoreDb = !!last?.bookmark && !last.dbRestoredAt && ["aborted", "rolled-back", "failed"].includes(last.state);

  const at = progress ? STEPS.findIndex(([s]) => s === progress.step) : -1;
  return (
    <section className="az-section" data-testid="update-from-admin">
      <h2>{t("Update from here")}</h2>
      <HelpLink section="updates" />
      <p className="az-sub">{t("Installs the latest release on Cloudflare from this page, without the toolkit. The current version keeps serving until the new one has been checked. If a check fails, nothing changes for visitors.")}</p>
      <ol className="az-sub upd-howto">
        <li>{t("In Cloudflare: My Profile › API Tokens › Create Token › Create Custom Token.")}</li>
        <li>{t("Permissions, for this account only: Workers Scripts: Edit · D1: Edit · Account Settings: Read.")}</li>
        <li>{t("TTL: set an end date within a few hours. The token is used for this update only and is never saved.")}</li>
      </ol>
      <div className="az-row">
        <input className="field" type="password" autoComplete="off" spellCheck={false} placeholder={t("Paste the Cloudflare API token")} aria-label={t("Cloudflare API token")} value={token} onChange={(e) => setToken(e.target.value)} disabled={busy} />
        <button type="button" className="btn-primary" disabled={busy || !updateAvailable || token.trim().length < 20} onClick={() => void update()}>
          <Icon name="refresh" size={16} />{updateAvailable && latest ? `${t("Update to")} ${latest.replace(/^v/, "")}` : t("Up to date")}
        </button>
        {last?.state === "live" && <button type="button" className="btn-secondary" disabled={busy || token.trim().length < 20} onClick={() => void undo()}>{t("Undo the last update")}</button>}
        {canRestoreDb && <button type="button" className="btn-secondary" data-testid="update-restore-db" disabled={busy || token.trim().length < 20} onClick={() => void restoreDb()}>{t("Put the database back")}</button>}
      </div>
      {last?.problem && <p className="az-msg az-msg-error" role="alert"><Icon name="error" size={16} /><span data-no-translate>{last.problem}</span></p>}
      {progress && (
        <ol className="upd-steps" aria-live="polite">
          {STEPS.map(([s, label], i) => (
            <li key={s} data-state={i < at ? "done" : i === at ? "now" : "next"}>
              <Icon name={i < at ? "ok" : i === at ? "refresh" : "clock"} size={14} />{label}
              {i === at && progress.total && progress.step === "assets" ? <span data-no-translate> ({progress.done ?? 0}/{progress.total})</span> : null}
            </li>
          ))}
        </ol>
      )}
      {done && <p className="az-msg az-msg-ok" role="status"><Icon name="ok" size={16} />{done}</p>}
      {error && <p className="az-msg az-msg-error" role="alert"><Icon name="error" size={16} /><span data-no-translate>{error}</span></p>}
      {status.history.length > 0 && (
        <details className="upd-history">
          <summary>{t("Recent updates")}</summary>
          <ul>
            {status.history.map((h) => (
              <li key={h.id}>
                <b data-no-translate>{h.from} → {h.to}</b> · {t(STATE_NAME[h.state] ?? h.state)} · <time>{new Date(h.finishedAt ?? h.startedAt).toLocaleString()}</time>
                {h.bookmark && <small> · {t("Database before the update (D1 Time Travel bookmark)")}: <code data-no-translate>{h.bookmark}</code></small>}
                {h.dbRestoredAt && <small> · {t("Database put back")} <time>{new Date(h.dbRestoredAt).toLocaleString()}</time></small>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
