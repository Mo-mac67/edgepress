"use client";

import { useState } from "react";
import { useAdminLoad } from "./use-admin-load";
import { useAdminUI } from "./ui";

type Item = { id: string; slug: string; title: Record<string, string>; live: boolean; changes: boolean; by?: string; at?: string; preview: string };

/** Owner's queue of team members' pages and posts waiting for approval (Overview). Hidden when empty. */
export function ApprovalsPanel() {
  const ui = useAdminUI();
  const [queue, setQueue] = useState<{ pages: Item[]; posts: Item[] } | null>(null);

  async function load(signal?: AbortSignal) {
    const r = await fetch("/api/admin/approvals", { signal }).catch(() => null);
    if (!r?.ok || signal?.aborted) return;
    setQueue(await r.json());
  }
  useAdminLoad(load);

  async function decide(kind: "pages" | "posts", item: Item, action: "approve" | "reject") {
    let note: string | null | undefined;
    if (action === "reject") {
      note = await ui.prompt({ title: "Send back for changes", label: "Note for the author (optional)", confirmLabel: "Send back" });
      if (note === null) return;
    } else if (!(await ui.confirm({ title: item.live ? "Publish these changes?" : "Publish this?", message: "Visitors see it right away. You can undo the publish from the Pages list.", confirmLabel: "Approve and publish" }))) return;
    const r = await fetch(`/api/admin/${kind}/${item.id}/review`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, note }) });
    if (r.ok) { ui.toast(action === "approve" ? "Published" : "Sent back to the author", "success"); load(); }
    else ui.toast((await r.json().catch(() => ({}))).error || "Failed", "error");
  }

  if (!queue || queue.pages.length + queue.posts.length === 0) return null;
  const rows: [("pages" | "posts"), Item][] = [...queue.pages.map((p) => ["pages", p] as ["pages", Item]), ...queue.posts.map((p) => ["posts", p] as ["posts", Item])];
  return (
    <section className="card mb-6 p-5">
      <h3 className="font-semibold">Approvals</h3>
      <p className="text-sm text-ink-soft">Your team&apos;s changes wait here. Preview them privately, then publish or send them back.</p>
      <table className="az-table mt-3 w-full">
        <thead><tr><th className="p-2">Item</th><th className="p-2">Change</th><th className="p-2">By</th><th className="p-2" /></tr></thead>
        <tbody>
          {rows.map(([kind, it]) => (
            <tr key={kind + it.id} className="border-t border-line">
              <td className="p-2" data-no-translate>{it.title?.en || Object.values(it.title ?? {})[0] || it.slug || "Home"}<p className="text-xs text-ink-soft">{kind === "posts" ? "Post" : "Page"} · /{kind === "posts" ? "blog/" : ""}{it.slug}</p></td>
              <td className="p-2">{it.changes ? "Edits to a live item" : "New, not yet live"}</td>
              <td className="p-2" data-no-translate>{it.by ?? "—"}<p className="text-xs text-ink-soft">{it.at ? new Date(it.at).toLocaleString() : ""}</p></td>
              <td className="p-2 text-right">
                <a className="ep-utility" href={it.preview} target="_blank" rel="noopener noreferrer">Preview</a>{" "}
                <button type="button" className="btn-secondary" onClick={() => decide(kind, it, "reject")}>Send back</button>{" "}
                <button type="button" className="btn-primary" onClick={() => decide(kind, it, "approve")}>Approve</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
