"use client";

import { useEffect, useMemo, useState } from "react";
import { Icon } from "./AdminIcon";
import { useAdminUI } from "./ui";

const t = (s: string) => s; // marks interface text for the admin catalog

type Kind = "page" | "api" | "action" | "browser";
type Entry = { id: string; at: string; ref: string; kind: Kind; message: string; stack?: string; path?: string; method?: string; route?: string; refs?: string[]; count?: number };
const KIND_LABEL: Record<Kind, string> = { page: t("Page"), api: t("API"), action: t("Form action"), browser: t("Admin browser") };

async function fetchErrors(): Promise<Entry[] | null> {
  const r = await fetch("/api/admin/errors", { cache: "no-store" }).catch(() => null);
  if (!r?.ok) return null;
  return ((await r.json().catch(() => null))?.errors ?? []) as Entry[];
}

/**
 * 4.0 Errors (owner): server errors and errors in the admin's browser, newest first, each with the reference the
 * person who hit it saw. Find one by its reference; open it for the details (stack) to share with support.
 */
export function ErrorsPanel() {
  const ui = useAdminUI();
  const [list, setList] = useState<Entry[] | null>(null);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<Kind | "all">("all");
  useEffect(() => {
    let live = true;
    void fetchErrors().then((l) => { if (live) setList(l ?? []); });
    return () => { live = false; };
  }, []);
  const shown = useMemo(() => (list ?? []).filter((e) => (kind === "all" || e.kind === kind) && (!q.trim() || `${e.ref} ${(e.refs ?? []).join(" ")} ${e.message} ${e.path ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()))), [list, q, kind]);

  async function clear() {
    if (!(await ui.confirm({ title: t("Clear the error log?"), message: t("Every stored error is removed. New errors are logged as before."), confirmLabel: t("Clear errors"), danger: true }))) return;
    const r = await fetch("/api/admin/errors", { method: "DELETE" });
    if (r.ok) { setList([]); ui.toast(t("Error log cleared"), "success"); } else ui.toast(t("That did not work"), "error");
  }

  return (
    <section className="card mb-5 p-4" aria-label={t("Errors")} id="errors">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-ink"><Icon name="error" size={18} />{t("Errors")}</h2>
          <p className="text-sm text-ink-soft">{t("Server errors and errors in the admin, with the reference people see. The newest 300 are kept.")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input className="field w-56" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Reference or text")} aria-label={t("Find an error")} />
          <select className="field w-40" value={kind} onChange={(e) => setKind(e.target.value as Kind | "all")} aria-label={t("Kind")}>
            <option value="all">{t("All kinds")}</option>
            {(Object.keys(KIND_LABEL) as Kind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
          {!!list?.length && <button type="button" className="btn-secondary text-sm" onClick={() => void clear()}><Icon name="trash" size={15} />{t("Clear")}</button>}
        </div>
      </div>
      {list === null ? <p className="mt-3 text-sm text-ink-soft">{t("Loading…")}</p> : !list.length ? (
        <p className="mt-3 flex items-center gap-2 text-sm text-ink-soft"><Icon name="ok" size={16} />{t("No errors logged.")}</p>
      ) : (
        <ul className="mt-3 divide-y divide-line">
          {shown.map((e) => (
            <li key={e.id}>
              <details className="group py-2">
                <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <span className="rounded bg-red-50 px-1.5 py-0.5 text-xs font-semibold text-red-800">{KIND_LABEL[e.kind] ?? e.kind}</span>
                  <span className="min-w-0 flex-1 truncate font-medium text-ink" data-no-translate>{e.message}</span>
                  <code className="text-xs text-ink-soft" data-no-translate>{e.method ? `${e.method} ` : ""}{e.path ?? ""}</code>
                  <span className="text-xs text-ink-soft" data-no-translate>{new Date(e.at).toLocaleString()}</span>
                </summary>
                <div className="mt-2 space-y-2 ps-2 text-sm">
                  <p className="flex flex-wrap items-center gap-2"><span>{t("Reference")}:</span> <code className="rounded bg-sand px-1.5 py-0.5" data-no-translate>{e.ref}</code>
                    <button type="button" className="text-xs font-semibold text-accent-dark underline" onClick={() => { void navigator.clipboard?.writeText(e.ref); ui.toast(t("Reference copied"), "success"); }}>{t("Copy")}</button>
                  </p>
                  {(e.count ?? 1) > 1 && <p className="text-xs text-ink-soft"><span>{t("Happened")}</span> <b data-no-translate>{e.count}×</b> {t("within a minute")}{e.refs?.length ? <>{" · "}{t("also seen as")} <code data-no-translate>{e.refs.join(", ")}</code></> : null}</p>}
                  {e.route && <p className="text-xs text-ink-soft"><span>{t("Route")}:</span> <code data-no-translate>{e.route}</code></p>}
                  {e.stack && <pre className="max-h-64 overflow-auto rounded-lg bg-brand-dark p-3 text-xs text-white/90" data-no-translate>{e.stack}</pre>}
                </div>
              </details>
            </li>
          ))}
          {!shown.length && <li className="py-3 text-sm text-ink-soft">{t("No error matches.")}</li>}
        </ul>
      )}
    </section>
  );
}

/** Overview: a warning when errors were logged in the last 24 hours (nothing otherwise). */
export function RecentErrorsCard({ onOpen }: { onOpen: () => void }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    void fetchErrors().then((l) => { if (live && l) setN(l.filter((e) => Date.parse(e.at) > Date.now() - 86_400_000).length); });
    return () => { live = false; };
  }, []);
  if (!n) return null;
  return (
    <div className="card mb-5 flex flex-wrap items-center justify-between gap-3 border-red-200 bg-red-50/60 p-4" role="status">
      <p className="flex items-center gap-2 text-sm font-medium text-red-900"><Icon name="error" size={18} /><span data-no-translate>{n}</span> <span>{n === 1 ? t("error in the last 24 hours") : t("errors in the last 24 hours")}</span></p>
      <button type="button" className="btn-secondary text-sm" onClick={onOpen}>{t("View errors")}</button>
    </div>
  );
}
