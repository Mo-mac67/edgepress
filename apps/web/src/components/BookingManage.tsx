"use client";

import { useEffect, useState } from "react";
import type { Dictionary } from "@/i18n/dictionaries";
import { BookingWidget, dayLabel, timeLabel } from "./BookingWidget";

type Info = { slot: string; status: string; service?: string; staff?: string; timeZone?: string; name: string; deposit: boolean };

/** 3.8: see, cancel or move an appointment from the email link. */
export function BookingManage({ locale, id, token, t }: { locale: string; id: string; token: string; t: Dictionary["booking"] }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "invalid" | "moving" | "busy">("loading");
  const [msg, setMsg] = useState("");
  const [current, setCurrent] = useState({ id, token });

  useEffect(() => {
    const c = new AbortController();
    fetch(`/api/booking/manage?id=${encodeURIComponent(current.id)}&t=${encodeURIComponent(current.token)}`, { signal: c.signal })
      .then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) { setState("invalid"); return; } setInfo(d.booking); setState("ready"); })
      .catch(() => { if (!c.signal.aborted) setState("invalid"); });
    return () => c.abort();
  }, [current]);

  async function cancel() {
    if (!window.confirm(t.cancelConfirm)) return;
    setState("busy");
    const r = await fetch("/api/booking/manage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "cancel", id: current.id, t: current.token }) }).catch(() => null);
    const d = await r?.json().catch(() => ({}));
    if (r?.ok) { setInfo((i) => (i ? { ...i, status: "cancelled" } : i)); setMsg(t.cancelled); } else setMsg(d?.error || t.failed);
    setState("ready");
  }

  if (state === "loading") return <p className="mt-8 text-center text-ink-soft">{t.loading}</p>;
  if (state === "invalid" || !info) return <p className="mt-8 text-center text-ink-soft" role="alert">{t.invalidLink}</p>;
  const [d, tm] = info.slot.split("T");
  const upcoming = info.status === "confirmed" || info.status === "pending";
  return (
    <div className="card mx-auto mt-8 max-w-xl space-y-4 p-6 text-start">
      <p className="text-lg font-semibold">{dayLabel(d, locale, { weekday: "long", day: "numeric", month: "long", year: "numeric" })} · {timeLabel(tm, locale)}</p>
      <p className="text-sm text-ink-soft">{[info.service ?? t.standard, info.staff].filter(Boolean).join(" · ")} · {t.timeZone} {(info.timeZone ?? "UTC").split("/").pop()?.replace(/_/g, " ")}</p>
      <p className="text-sm"><span className="rounded bg-accent-soft px-2 py-0.5 text-accent-dark">{t.status[info.status as keyof typeof t.status] ?? info.status}</span></p>
      {msg && <p className="rounded bg-accent-soft p-3 text-sm text-accent-dark" role="status">{msg}</p>}
      {upcoming && state !== "moving" && (
        <div className="flex flex-wrap gap-2">
          <a className="btn-secondary" href={`/api/booking/ics?id=${current.id}&t=${current.token}`}>{t.addToCalendar}</a>
          {info.deposit ? <p className="text-sm text-ink-soft">{t.depositMove}</p> : <button type="button" className="btn-secondary" onClick={() => setState("moving")}>{t.reschedule}</button>}
          <button type="button" className="btn-secondary text-red-700" disabled={state === "busy"} onClick={cancel}>{t.cancel}</button>
        </div>
      )}
      {state === "moving" && (
        <BookingWidget locale={locale} t={t} reschedule={current} onMoved={(b) => { setMsg(t.moved); setCurrent({ id: b.id, token: b.token }); window.history.replaceState(null, "", `/${locale}/booking/${b.id}?t=${b.token}`); }} />
      )}
    </div>
  );
}
