"use client";

import { useState } from "react";
import { useAdminLoad } from "./use-admin-load";
import { useAdminUI } from "./ui";
import { Icon } from "./AdminIcon";
import { HelpLink } from "./HelpLink";

const t = (s: string) => s;
type Review = { id: string; name: string; rating: number; text: string; status: "pending" | "approved" | "hidden"; createdAt: string; service?: string; visit?: string };

/**
 * 4.0 Appointments › Reviews: what customers wrote after a completed visit (link in the thank-you email). The owner
 * approves or hides; the words are never edited. Approved reviews can be shown by a Testimonials block.
 */
export function ReviewsPanel({ askReview, onAskReview }: { askReview: boolean; onAskReview: (on: boolean) => void }) {
  const ui = useAdminUI();
  const [reviews, setReviews] = useState<Review[] | null>(null);
  const [summary, setSummary] = useState({ count: 0, average: 0 });
  const [filter, setFilter] = useState<"pending" | "approved" | "hidden" | "all">("pending");
  // 4.1: the server sends one status at a time, a page at a time, with the counts of all.
  const [limit, setLimit] = useState(200);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  async function load(signal?: AbortSignal) {
    const r = await fetch(`/api/admin/reviews?limit=${limit}${filter === "all" ? "" : `&status=${filter}`}`, { signal }).catch(() => null);
    if (!r?.ok || signal?.aborted) return;
    const d = await r.json();
    setReviews(d.reviews ?? []);
    setTotal(d.total ?? (d.reviews ?? []).length);
    setCounts(d.counts ?? null);
    setSummary(d.summary ?? { count: 0, average: 0 });
  }
  useAdminLoad(load, `${filter}|${limit}`);
  async function setStatus(id: string, status: Review["status"]) {
    const r = await fetch("/api/admin/reviews", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, status }) });
    if (r.ok) { ui.toast(status === "approved" ? t("Review approved: it can now appear on the site") : status === "hidden" ? t("Review hidden") : t("Review back to waiting"), "success"); await load(); }
    else ui.toast(t("Could not update the review"), "error");
  }
  async function remove(id: string) {
    if (!(await ui.confirm({ title: t("Delete this review?"), message: t("It is removed for good. Hiding it keeps it out of the site without deleting it."), confirmLabel: t("Delete"), danger: true }))) return;
    const r = await fetch(`/api/admin/reviews?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    if (r.ok) { ui.toast(t("Review deleted"), "success"); await load(); }
  }
  if (!reviews) return <p className="text-ink-soft">{t("Loading…")}</p>;
  const shown = reviews.filter((r) => filter === "all" || r.status === filter);
  const count = (s: Review["status"]) => counts?.[s] ?? reviews.filter((r) => r.status === s).length;
  return (
    <div className="space-y-4" data-testid="reviews-panel">
      <div className="card flex flex-wrap items-center gap-4 p-5">
        <div className="min-w-0 flex-1">
          <h3 className="flex flex-wrap items-center gap-3 font-semibold">{t("Customer reviews")} <HelpLink section="reviews" /></h3>
          <p className="text-sm text-ink-soft">{t("After you mark an appointment completed, the thank-you email can ask the customer for a review. Reviews wait here until you approve them, then a Testimonials block set to show customer reviews displays them, marked as verified visits.")}</p>
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" checked={askReview} onChange={(e) => onAskReview(e.target.checked)} />
          {t("Ask for a review in the thank-you email")}
        </label>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="card p-4"><p className="text-xs text-ink-soft">{t("Waiting")}</p><p className="text-2xl font-semibold">{count("pending")}</p></div>
        <div className="card p-4"><p className="text-xs text-ink-soft">{t("Approved")}</p><p className="text-2xl font-semibold">{summary.count}</p></div>
        <div className="card p-4"><p className="text-xs text-ink-soft">{t("Average rating")}</p><p className="text-2xl font-semibold" data-no-translate>{summary.count ? `${summary.average} ★` : "—"}</p></div>
        <div className="card p-4"><p className="text-xs text-ink-soft">{t("Hidden")}</p><p className="text-2xl font-semibold">{count("hidden")}</p></div>
      </div>
      <div className="az-seg az-seg-text" role="group" aria-label={t("Show")}>
        {(["pending", "approved", "hidden", "all"] as const).map((f) => (
          <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>{f === "pending" ? t("Waiting") : f === "approved" ? t("Approved") : f === "hidden" ? t("Hidden") : t("All")}</button>
        ))}
      </div>
      {shown.length === 0 && <p className="card p-6 text-ink-soft">{filter === "pending" ? t("No reviews are waiting.") : t("No reviews here yet.")}</p>}
      <ul className="space-y-3">
        {shown.map((r) => (
          <li key={r.id} className="card p-5" data-review={r.id}>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-lg tracking-[0.1em] text-accent" aria-label={`${r.rating} / 5`}>{"★".repeat(r.rating)}<span className="text-line">{"★".repeat(5 - r.rating)}</span></span>
              <b data-no-translate>{r.name}</b>
              <span className="text-xs text-ink-soft" data-no-translate>{[r.service, r.visit].filter(Boolean).join(" · ")}</span>
              <span className="ms-auto text-xs text-ink-soft">{r.status === "approved" ? t("Approved") : r.status === "hidden" ? t("Hidden") : t("Waiting")}</span>
            </div>
            <p className="mt-2 whitespace-pre-line text-ink" data-no-translate dir="auto">{r.text}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {r.status !== "approved" && <button type="button" className="btn-primary text-sm" onClick={() => void setStatus(r.id, "approved")}><Icon name="ok" size={16} />{t("Approve")}</button>}
              {r.status !== "hidden" && <button type="button" className="btn-secondary text-sm" onClick={() => void setStatus(r.id, "hidden")}>{t("Hide")}</button>}
              <button type="button" className="btn-secondary text-sm" onClick={() => void remove(r.id)}>{t("Delete")}</button>
            </div>
          </li>
        ))}
      </ul>
      {reviews.length < total && <button type="button" className="btn-secondary" data-testid="reviews-more" onClick={() => setLimit((n) => n + 200)}>{t("Show more")} <span data-no-translate>({reviews.length}/{total})</span></button>}
    </div>
  );
}
