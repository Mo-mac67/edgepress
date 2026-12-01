"use client";

import { useEffect, useState } from "react";

/** Public appointment picker: date → free slots → name/email → confirm. */
export function BookingWidget({ locale }: { locale: string }) {
  const fr = locale === "fr";
  const today = new Date().toISOString().slice(0, 10);
  const [date, setDate] = useState(today);
  const [serviceId,setServiceId]=useState("");
  const [services,setServices]=useState<{id:string;name:string;duration:number;price:number;deposit?:number}[]>([]);
  const [staff,setStaff]=useState<{id:string;name:string}[]>([]);
  const [staffId,setStaffId]=useState("any");
  const [currency,setCurrency]=useState("usd");
  const [returned]=useState(()=>typeof window!=="undefined"&&new URLSearchParams(window.location.search).has("booked"));
  const [zone,setZone]=useState("UTC");
  const [emailSent,setEmailSent]=useState(false);
  const [slots, setSlots] = useState<string[]>([]);
  const [time, setTime] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [state, setState] = useState<"idle" | "loading" | "sending" | "done">("loading");
  const [err, setErr] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/booking?date=${date}&service=${encodeURIComponent(serviceId)}&staff=${encodeURIComponent(staffId)}`, { signal: controller.signal })
      .then((r) => r.json())
      .then((d) => { setSlots(d.slots ?? []); setServices(d.services??[]); setStaff(d.staff??[]); setCurrency(d.depositCurrency??"usd"); setZone(d.timeZone??"UTC"); })
      .catch(() => { if (!controller.signal.aborted) setSlots([]); })
      .finally(() => { if (!controller.signal.aborted) setState("idle"); });
    return () => controller.abort();
  }, [date,serviceId,staffId]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState("sending");
    setErr("");
    const res = await fetch("/api/booking", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date, time, name, email, note, serviceId: serviceId || undefined, staffId, locale, path: window.location.pathname }),
    }).catch(() => null);
    const d = await res?.json().catch(() => ({}));
    if (res?.ok && typeof d?.checkout === "string" && d.checkout.startsWith("https://")) { window.location.assign(d.checkout); return; }
    if (res?.ok) { setEmailSent(d?.emailSent===true); setState("done"); }
    else {
      setState("idle");
      setErr(d?.error || (fr ? "Échec de la réservation" : "Couldn't book — try another slot"));
      fetch(`/api/booking?date=${date}&service=${encodeURIComponent(serviceId)}&staff=${encodeURIComponent(staffId)}`).then((r) => r.json()).then((x) => setSlots(x.slots ?? [])).catch(() => {});
    }
  }

  const chosen = services.find(x=>x.id===serviceId);
  if (returned) {
    return (
      <p className="mx-auto mt-6 max-w-md rounded-lg bg-accent-soft p-4 text-center font-medium text-accent-dark">
        {fr ? "Merci ! Votre acompte est en cours de confirmation ; vous recevrez un e-mail." : "Thank you! Your deposit is being confirmed; you'll receive an email."}
      </p>
    );
  }
  if (state === "done") {
    return (
      <p className="mx-auto mt-6 max-w-md rounded-lg bg-accent-soft p-4 text-center font-medium text-accent-dark">
        {fr ? `Réservé ! ${date} à ${time}. ${emailSent ? "Confirmation envoyée." : ""}` : `Booked! ${date} at ${time}. ${emailSent ? "Confirmation sent." : ""}`}
      </p>
    );
  }

  return (
    <form onSubmit={submit} className="mx-auto mt-6 max-w-md space-y-4 text-left">
      <p className="text-xs text-ink-soft">{zone}</p>
      {services.length>0 && <label className="block text-sm">Service<select className="field" value={serviceId} onChange={e=>{ if (e.target.value !== serviceId) { setTime(""); setState("loading"); setServiceId(e.target.value); } }}><option value="">Standard appointment</option>{services.map(x=><option key={x.id} value={x.id}>{x.name} · {x.duration} min{x.deposit ? ` · ${fr ? "acompte" : "deposit"} ${x.deposit} ${currency.toUpperCase()}` : ""}</option>)}</select></label>}
      {staff.length>0 && <label className="block text-sm">{fr ? "Avec" : "With"}<select className="field" value={staffId} onChange={e=>{ if (e.target.value !== staffId) { setTime(""); setState("loading"); setStaffId(e.target.value); } }}><option value="any">{fr ? "Peu importe" : "Anyone available"}</option>{staff.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
      <label className="block">
        <span className="mb-1 block text-sm font-medium text-ink">{fr ? "Date" : "Date"}</span>
        <input type="date" className="field" min={today} value={date} onChange={(e) => { if (e.target.value !== date) { setTime(""); setState("loading"); setDate(e.target.value); } }} required />
      </label>
      <div>
        <span className="mb-1 block text-sm font-medium text-ink">{fr ? "Heure" : "Time"}</span>
        {state === "loading" ? (
          <p className="text-sm text-ink-soft">{fr ? "Chargement…" : "Loading…"}</p>
        ) : slots.length === 0 ? (
          <p className="text-sm text-ink-soft">{fr ? "Aucun créneau ce jour-là — essayez une autre date." : "No slots that day — try another date."}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {slots.map((s) => (
              <button key={s} type="button" onClick={() => setTime(s)}
                className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${time === s ? "bg-brand text-white" : "border border-line text-ink hover:border-brand"}`}>
                {s}
              </button>
            ))}
          </div>
        )}
      </div>
      {time && (
        <>
          <input className="field" placeholder={fr ? "Votre nom" : "Your name"} value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80} />
          <input type="email" className="field" placeholder={fr ? "votre@email.com" : "you@email.com"} value={email} onChange={(e) => setEmail(e.target.value)} required />
          <textarea className="field min-h-[70px]" placeholder={fr ? "Note (optionnel)" : "Anything we should know? (optional)"} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
          {err && <p className="text-sm text-red-600">{err}</p>}
          <button type="submit" disabled={state === "sending"} className="btn-primary w-full">
            {state === "sending" ? "…" : chosen?.deposit ? (fr ? `Payer l'acompte et réserver · ${time}` : `Pay deposit and book · ${time}`) : fr ? `Réserver ${date} · ${time}` : `Book ${date} · ${time}`}
          </button>
        </>
      )}
    </form>
  );
}
