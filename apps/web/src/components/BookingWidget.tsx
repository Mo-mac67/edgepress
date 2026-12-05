"use client";

import { useEffect, useMemo, useState } from "react";
import type { Dictionary } from "@/i18n/dictionaries";

type Strings = Dictionary["booking"];
type Service = { id: string; name: string; duration: number; price: number; deposit?: number };
type Day = { date: string; open: boolean };

/** Intl locale for dates and digits: Persian shows the Persian (Solar Hijri) calendar and digits. */
export function intlLocale(locale: string): string {
  return locale === "fa" ? "fa-IR" : locale === "fr" ? "fr-CA" : locale;
}
/** A calendar date ("2026-12-02") in the visitor's language, independent of the device time zone. */
export function dayLabel(date: string, locale: string, opts: Intl.DateTimeFormatOptions): string {
  try { return new Intl.DateTimeFormat(intlLocale(locale), { timeZone: "UTC", ...opts }).format(new Date(`${date}T12:00:00Z`)); } catch { return date; }
}
/** A wall time ("09:30") with the language's digits. */
export function timeLabel(time: string, locale: string): string {
  try { return new Intl.DateTimeFormat(intlLocale(locale), { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(`2000-01-01T${time}:00Z`)); } catch { return time; }
}

/**
 * Public appointment picker (3.8): a strip of days counted from the business's own date (not the visitor's or
 * UTC), the free times of the chosen day, then name and email. Texts come from the site dictionary, dates use the
 * visitor's language (Persian: Persian calendar). With `reschedule`, it moves an existing appointment instead.
 */
export function BookingWidget({ locale, t, reschedule, onMoved }: { locale: string; t: Strings; reschedule?: { id: string; token: string }; onMoved?: (b: { id: string; slot: string; token: string }) => void }) {
  const [days, setDays] = useState<Day[]>([]);
  const [today, setToday] = useState("");
  const [date, setDate] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [services, setServices] = useState<Service[]>([]);
  const [staff, setStaff] = useState<{ id: string; name: string }[]>([]);
  const [staffId, setStaffId] = useState("any");
  const [currency, setCurrency] = useState("usd");
  const [returned] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).has("booked"));
  const [zone, setZone] = useState("UTC");
  const [emailSent, setEmailSent] = useState(false);
  const [booked, setBooked] = useState<{ id?: string; token?: string; slot: string; paidByGift?: boolean; giftCard?: boolean } | null>(null);
  const [slots, setSlots] = useState<string[]>([]);
  const [time, setTime] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  // 4.0: text messages (offered when the business turned them on).
  const [smsOffered, setSmsOffered] = useState(false);
  const [phone, setPhone] = useState("");
  const [smsOk, setSmsOk] = useState(false);
  // 4.0: gift cards (when the business accepts them online).
  const [giftOffered, setGiftOffered] = useState(false);
  const [giftOpen, setGiftOpen] = useState(false);
  const [giftCode, setGiftCode] = useState("");
  const [state, setState] = useState<"idle" | "loading" | "sending" | "done">("loading");
  const [err, setErr] = useState("");

  const query = useMemo(() => `/api/booking?calendar=1&date=${date}&service=${encodeURIComponent(serviceId)}&staff=${encodeURIComponent(staffId)}${reschedule ? `&booking=${encodeURIComponent(reschedule.id)}&t=${encodeURIComponent(reschedule.token)}` : ""}`, [date, serviceId, staffId, reschedule]);
  useEffect(() => {
    const controller = new AbortController();
    fetch(query, { signal: controller.signal })
      .then((r) => r.json())
      .then((d) => {
        setServices(d.services ?? []); setStaff(d.staff ?? []); setCurrency(d.depositCurrency ?? "usd"); setZone(d.timeZone ?? "UTC"); setSmsOffered(d.sms === true); setGiftOffered(d.giftCards === true);
        if (Array.isArray(d.days)) { setDays(d.days); setToday(d.today ?? ""); }
        if (!date) {
          // First load: start on the first day that can have appointments.
          const first = (d.days as Day[] | undefined)?.find((x) => x.open)?.date ?? d.today ?? "";
          if (first) setDate(first);
          else setState("idle");
          return;
        }
        setSlots(d.slots ?? []);
        setState("idle");
      })
      .catch(() => { if (!controller.signal.aborted) { setSlots([]); setState("idle"); } });
    return () => controller.abort();
  }, [query, date]);

  function pick(next: { date?: string; serviceId?: string; staffId?: string }) {
    setTime(""); setState("loading");
    if (next.date !== undefined) setDate(next.date);
    if (next.serviceId !== undefined) setServiceId(next.serviceId);
    if (next.staffId !== undefined) setStaffId(next.staffId);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState("sending");
    setErr("");
    const res = reschedule
      ? await fetch("/api/booking/manage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "reschedule", id: reschedule.id, t: reschedule.token, date, time }) }).catch(() => null)
      : await fetch("/api/booking", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ date, time, name, email, note, serviceId: serviceId || undefined, staffId, locale, path: window.location.pathname, ...(smsOffered && phone.trim() ? { phone, sms: smsOk } : {}), ...(giftOffered && giftCode.trim() ? { giftCode } : {}) }) }).catch(() => null);
    const d = await res?.json().catch(() => ({}));
    if (res?.ok && typeof d?.checkout === "string" && d.checkout.startsWith("https://")) { window.location.assign(d.checkout); return; }
    if (res?.ok) {
      if (reschedule && d?.booking) { onMoved?.(d.booking); return; }
      setEmailSent(d?.emailSent === true); setBooked(d?.booking ?? { slot: `${date}T${time}` }); setState("done");
      return;
    }
    setState("idle");
    setErr(d?.code === "gift" ? t.giftInvalid : d?.error || t.failed);
    fetch(query).then((r) => r.json()).then((x) => setSlots(x.slots ?? [])).catch(() => {});
  }

  const chosen = services.find((x) => x.id === serviceId);
  const box = "mx-auto mt-6 max-w-md rounded-lg bg-accent-soft p-4 text-center font-medium text-accent-dark";
  if (returned) return <p className={box}>{t.depositPending}</p>;
  if (state === "done" && booked) {
    const [d, tm] = booked.slot.split("T");
    return (
      <div className={box}>
        <p>{t.booked} {dayLabel(d, locale, { weekday: "long", day: "numeric", month: "long" })} · {timeLabel(tm, locale)}</p>
        {emailSent && <p className="mt-1 text-sm font-normal">{t.confirmationSent}</p>}
        {booked.paidByGift && <p className="mt-1 text-sm font-normal">{t.paidByGift}</p>}
        {booked.giftCard && <p className="mt-1 text-sm font-normal">{t.giftNoted}</p>}
        {booked.id && booked.token && (
          <p className="mt-3 flex flex-wrap justify-center gap-3 text-sm">
            <a className="underline" href={`/${locale}/booking/${booked.id}?t=${booked.token}`}>{t.manageLink}</a>
            <a className="underline" href={`/api/booking/ics?id=${booked.id}&t=${booked.token}`}>{t.addToCalendar}</a>
          </p>
        )}
      </div>
    );
  }

  const zoneName = zone.split("/").pop()?.replace(/_/g, " ") ?? zone;
  return (
    <form onSubmit={submit} className="mx-auto mt-6 max-w-xl space-y-4 text-start" data-booking-widget>
      <p className="text-xs text-ink-soft">{t.timeZone} {zoneName}</p>
      {!reschedule && services.length > 0 && (
        <label className="block text-sm">{t.service}
          <select className="field" value={serviceId} onChange={(e) => { if (e.target.value !== serviceId) pick({ serviceId: e.target.value }); }}>
            <option value="">{t.standard}</option>
            {services.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.duration} {t.minutes}{x.deposit ? ` · ${t.deposit} ${x.deposit} ${currency.toUpperCase()}` : ""}</option>)}
          </select>
        </label>
      )}
      {!reschedule && staff.length > 0 && (
        <label className="block text-sm">{t.with}
          <select className="field" value={staffId} onChange={(e) => { if (e.target.value !== staffId) pick({ staffId: e.target.value }); }}>
            <option value="any">{t.anyone}</option>
            {staff.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>
      )}
      <div>
        <span className="mb-1 block text-sm font-medium text-ink">{t.date}</span>
        <div className="flex gap-2 overflow-x-auto pb-1" role="listbox" aria-label={t.date}>
          {days.map((x) => (
            <button key={x.date} type="button" role="option" aria-selected={date === x.date} disabled={!x.open}
              onClick={() => { if (x.date !== date) pick({ date: x.date }); }}
              className={`shrink-0 rounded-lg border px-3 py-2 text-center text-xs leading-tight ${date === x.date ? "border-brand bg-brand text-white" : x.open ? "border-line text-ink hover:border-brand" : "border-line text-ink-soft opacity-50"}`}>
              <span className="block font-semibold">{x.date === today ? t.today : dayLabel(x.date, locale, { weekday: "short" })}</span>
              <span className="block">{dayLabel(x.date, locale, { day: "numeric", month: "short" })}</span>
              {!x.open && <span className="block">{t.closed}</span>}
            </button>
          ))}
        </div>
      </div>
      <div>
        <span className="mb-1 block text-sm font-medium text-ink">{t.time}</span>
        {state === "loading" ? (
          <p className="text-sm text-ink-soft">{t.loading}</p>
        ) : slots.length === 0 ? (
          <p className="text-sm text-ink-soft">{t.noSlots}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {slots.map((s) => (
              <button key={s} type="button" onClick={() => setTime(s)} aria-pressed={time === s}
                className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${time === s ? "bg-brand text-white" : "border border-line text-ink hover:border-brand"}`}>
                {timeLabel(s, locale)}
              </button>
            ))}
          </div>
        )}
      </div>
      {time && (
        <>
          {!reschedule && (
            <>
              <input className="field" placeholder={t.name} aria-label={t.name} value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80} />
              <input type="email" className="field" placeholder={t.email} aria-label={t.email} dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} required />
              <textarea className="field min-h-[70px]" placeholder={t.note} aria-label={t.note} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
              {smsOffered && (
                <>
                  <input type="tel" className="field" placeholder={t.phone} aria-label={t.phone} dir="ltr" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={20} />
                  <label className="flex items-start gap-2 text-sm text-ink">
                    <input type="checkbox" className="mt-1" checked={smsOk} disabled={!phone.trim()} onChange={(e) => setSmsOk(e.target.checked)} />
                    <span>{t.smsOptIn}</span>
                  </label>
                </>
              )}
              {giftOffered && (giftOpen ? (
                <input className="field font-mono uppercase" dir="ltr" placeholder={t.giftCode} aria-label={t.giftCode} value={giftCode} onChange={(e) => setGiftCode(e.target.value)} maxLength={24} autoComplete="off" data-gift-code-input />
              ) : (
                <button type="button" className="text-start text-sm font-semibold text-accent-dark underline" onClick={() => setGiftOpen(true)}>{t.haveGift}</button>
              ))}
            </>
          )}
          {err && <p className="text-sm text-red-600" role="alert">{err}</p>}
          <button type="submit" disabled={state === "sending"} className="btn-primary w-full">
            {state === "sending" ? "…" : `${reschedule ? t.reschedule : chosen?.deposit && !giftCode.trim() ? t.payAndBook : t.book} · ${dayLabel(date, locale, { weekday: "short", day: "numeric", month: "short" })} · ${timeLabel(time, locale)}`}
          </button>
        </>
      )}
    </form>
  );
}
