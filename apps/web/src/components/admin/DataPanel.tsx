"use client";

import { useState } from "react";
import { useAdminLoad } from "./use-admin-load";
import { useAdminUI } from "./ui";

type Row = { name: string; ready: string | null; inProgress: boolean; ok: boolean; docs: number; indexed: number };
type Status = { supported: boolean; collections: Row[] };

/** Administration › Updates › Data: state of the record migration and index after an update. */
export function DataPanel() {
  const ui = useAdminUI();
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState("");

  async function load(signal?: AbortSignal) {
    const r = await fetch("/api/admin/data", { signal }).catch(() => null);
    if (!r?.ok || signal?.aborted) return;
    setStatus(await r.json());
  }
  useAdminLoad(load);

  async function act(action: string, collection?: string) {
    setBusy(action + (collection ?? ""));
    try {
      const r = await fetch("/api/admin/data", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, collection }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Failed");
      ui.toast(action === "downgrade-copy" ? `Compatibility copy written (${d.entries} entries)` : d.done ? "Data is up to date" : "Step done; the rest continues automatically", "success");
      await load();
    } catch (e) {
      ui.toast(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy("");
    }
  }

  if (!status) return null;
  return (
    <section className="card mt-6 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold">Data</h3>
          <p className="text-sm text-ink-soft">
            {status.supported
              ? "Bookings, entries, submissions, orders and leads are stored one record each and indexed for fast lists. Updates move older data automatically, in small steps."
              : "This storage has no index; lists read the records directly, which is fine for small sites."}
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" className="btn-secondary" disabled={!!busy} onClick={() => act("run")}>{busy === "run" ? "Working…" : "Run now"}</button>
          <button type="button" className="btn-secondary" disabled={!!busy} onClick={() => act("downgrade-copy")} title="Before installing a version older than 3.3">Prepare downgrade</button>
        </div>
      </div>
      {status.supported && (
        <table className="az-table mt-4 w-full">
          <thead><tr><th className="p-2">Records</th><th className="p-2">Stored</th><th className="p-2">Indexed</th><th className="p-2">State</th><th className="p-2" /></tr></thead>
          <tbody>
            {status.collections.map((c) => (
              <tr key={c.name} className="border-t border-line">
                <td className="p-2 capitalize">{c.name}</td>
                <td className="p-2">{c.docs}</td>
                <td className="p-2">{c.indexed}</td>
                <td className="p-2">{c.ready && c.ok ? "Ready" : c.inProgress ? "Building…" : c.ready ? "Needs repair" : "Waiting"}</td>
                <td className="p-2 text-right">
                  <button type="button" className="ep-utility" disabled={!!busy} onClick={() => act("rebuild", c.name)}>Rebuild</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
