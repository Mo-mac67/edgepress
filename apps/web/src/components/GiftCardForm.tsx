"use client";

import { useEffect, useState } from "react";
import { formatGiftMoney } from "@/lib/giftcard-block";

type Dict = Record<"amount" | "other" | "range" | "forWhom" | "forMe" | "forSomeone" | "toName" | "toEmail" | "fromName" | "message" | "yourEmail" | "buy" | "opening" | "secure" | "thanks" | "preparing" | "yourCode" | "emailed" | "copy" | "copied" | "test" | "use" | "balanceTitle" | "code" | "check" | "balance" | "used" | "invalid" | "unavailable" | "failed" | "badEmail" | "badAmount" | "preview", string>;

const money = (minor: number, currency: string, locale: string) => formatGiftMoney(minor, currency, locale);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * 4.0 gift card block: choose an amount, who it is for, pay on Stripe; back on the page the code is shown (and
 * emailed). Also checks what is left on a card. `pageId` is empty on the editor canvas (nothing can be bought there).
 */
export function GiftCardForm({ pageId, blockId, locale, currency, fixed, custom, min, max, showBalance, t }: {
  pageId?: string; blockId: string; locale: string; currency: string; fixed: number[]; custom: boolean; min: number; max: number; showBalance: boolean; t: Dict;
}) {
  const [amount, setAmount] = useState<number | "other">(fixed[1] ?? fixed[0] ?? "other");
  const [other, setOther] = useState("");
  const [forSomeone, setForSomeone] = useState(false);
  const [f, setF] = useState({ toName: "", toEmail: "", fromName: "", message: "", buyerEmail: "" });
  const [state, setState] = useState<"idle" | "sending">("idle");
  const [err, setErr] = useState("");
  const [done, setDone] = useState<{ ready: boolean; code?: string; amount?: number; currency?: string; emailedTo?: string | null; test?: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  const [bCode, setBCode] = useState("");
  const [bResult, setBResult] = useState("");

  // Back from Stripe: ?gift=cs_… — ask for the card until the payment is recorded (the webhook makes it).
  useEffect(() => {
    const session = new URLSearchParams(window.location.search).get("gift");
    if (!session || !/^cs_[A-Za-z0-9_]+$/.test(session)) return;
    let stop = false;
    let tries = 0;
    const ask = async () => {
      const r = await fetch(`/api/giftcards?session=${encodeURIComponent(session)}`).then((x) => x.json()).catch(() => null);
      if (stop) return;
      if (r?.ready) { setDone(r); return; }
      setDone((d) => d ?? { ready: false });
      if (++tries < 40) setTimeout(ask, 1500);
    };
    void ask();
    return () => { stop = true; };
  }, []);

  const chosen = amount === "other" ? Math.round(Number(other.replace(",", ".")) * 100) : amount;

  async function buy(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (!pageId) return;
    if (!Number.isSafeInteger(chosen) || (amount === "other" && (chosen < min || chosen > max))) { setErr(t.badAmount); return; }
    if (!EMAIL_RE.test(f.buyerEmail) || (forSomeone && !EMAIL_RE.test(f.toEmail))) { setErr(t.badEmail); return; }
    setState("sending");
    const res = await fetch("/api/giftcards/checkout", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pageId, blockId, locale, amount: chosen, buyerEmail: f.buyerEmail, ...(forSomeone ? { toName: f.toName, toEmail: f.toEmail, fromName: f.fromName, message: f.message } : {}) }),
    }).catch(() => null);
    const d = await res?.json().catch(() => ({}));
    if (res?.ok && typeof d?.url === "string" && d.url.startsWith("https://")) { window.location.assign(d.url); return; }
    setState("idle");
    setErr(d?.error === "unavailable" ? t.unavailable : d?.error === "amount" ? t.badAmount : d?.error === "email" ? t.badEmail : t.failed);
  }

  async function checkBalance(e: React.FormEvent) {
    e.preventDefault();
    setBResult("");
    const res = await fetch("/api/giftcards", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: bCode }) }).catch(() => null);
    const d = await res?.json().catch(() => ({}));
    if (res?.ok) setBResult(d.active ? t.balance.replace("{amount}", money(d.balance, d.currency, locale)) : t.used);
    else setBResult(res?.status === 429 ? t.failed : t.invalid);
  }

  if (done) {
    return (
      <div className="card mx-auto mt-8 max-w-lg p-8 text-center" role="status" data-gift-result>
        {!done.ready ? <p className="text-ink-soft">{t.preparing}</p> : (
          <>
            <p className="font-display text-xl font-bold text-heading">{t.thanks}</p>
            {done.code && (
              <>
                <p className="mt-4 text-sm text-ink-soft">{t.yourCode} · {money(done.amount!, done.currency!, locale)}</p>
                <p className="mt-1 select-all font-mono text-2xl font-bold tracking-wider text-heading" dir="ltr" data-gift-code>{done.code}</p>
                <button type="button" className="btn-secondary mt-3 text-sm" onClick={() => { void navigator.clipboard?.writeText(done.code!).then(() => setCopied(true)).catch(() => {}); }}>{copied ? t.copied : t.copy}</button>
              </>
            )}
            {done.emailedTo && <p className="mt-3 text-sm text-ink-soft">{t.emailed.replace("{email}", done.emailedTo)}</p>}
            <p className="mt-3 text-sm text-ink-soft">{t.use}</p>
            {done.test && <p className="mt-3 text-xs font-semibold text-red-700">{t.test}</p>}
          </>
        )}
      </div>
    );
  }

  const field = "field mt-1.5";
  return (
    <div className="mx-auto mt-8 max-w-xl text-start">
      <form onSubmit={buy} className="card space-y-5 p-6 sm:p-8" data-gift-form>
        <fieldset>
          <legend className="mb-2 text-sm font-semibold text-ink">{t.amount}</legend>
          <div className="flex flex-wrap gap-2">
            {fixed.map((a) => (
              <button key={a} type="button" aria-pressed={amount === a} onClick={() => setAmount(a)}
                className={`rounded-lg px-4 py-2 font-semibold ${amount === a ? "bg-brand text-white" : "border border-line text-ink hover:border-brand"}`}>{money(a, currency, locale)}</button>
            ))}
            {custom && (
              <button type="button" aria-pressed={amount === "other"} onClick={() => setAmount("other")}
                className={`rounded-lg px-4 py-2 font-semibold ${amount === "other" ? "bg-brand text-white" : "border border-line text-ink hover:border-brand"}`}>{t.other}</button>
            )}
          </div>
          {amount === "other" && (
            <label className="mt-3 block text-sm text-ink-soft">{t.range.replace("{min}", money(min, currency, locale)).replace("{max}", money(max, currency, locale))}
              <input className={field} inputMode="decimal" dir="ltr" value={other} onChange={(e) => setOther(e.target.value)} aria-label={t.other} />
            </label>
          )}
        </fieldset>
        <fieldset>
          <legend className="mb-2 text-sm font-semibold text-ink">{t.forWhom}</legend>
          <div className="flex flex-wrap gap-2">
            <button type="button" aria-pressed={!forSomeone} onClick={() => setForSomeone(false)} className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${!forSomeone ? "bg-brand text-white" : "border border-line text-ink"}`}>{t.forMe}</button>
            <button type="button" aria-pressed={forSomeone} onClick={() => setForSomeone(true)} className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${forSomeone ? "bg-brand text-white" : "border border-line text-ink"}`}>{t.forSomeone}</button>
          </div>
        </fieldset>
        {forSomeone && (
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-semibold text-ink">{t.toName}<input className={field} maxLength={80} value={f.toName} onChange={(e) => setF({ ...f, toName: e.target.value })} /></label>
            <label className="block text-sm font-semibold text-ink">{t.toEmail}<input className={field} type="email" dir="ltr" maxLength={120} required value={f.toEmail} onChange={(e) => setF({ ...f, toEmail: e.target.value })} /></label>
            <label className="block text-sm font-semibold text-ink sm:col-span-2">{t.fromName}<input className={field} maxLength={80} value={f.fromName} onChange={(e) => setF({ ...f, fromName: e.target.value })} /></label>
            <label className="block text-sm font-semibold text-ink sm:col-span-2">{t.message}<textarea className={`${field} min-h-20`} maxLength={300} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} /></label>
          </div>
        )}
        <label className="block text-sm font-semibold text-ink">{t.yourEmail}<input className={field} type="email" dir="ltr" maxLength={120} required value={f.buyerEmail} onChange={(e) => setF({ ...f, buyerEmail: e.target.value })} /></label>
        {err && <p className="text-sm text-red-700" role="alert">{err}</p>}
        {pageId ? (
          <button type="submit" className="btn-primary w-full" disabled={state === "sending"}>{state === "sending" ? t.opening : `${t.buy}${Number.isSafeInteger(chosen) && chosen > 0 ? ` · ${money(chosen, currency, locale)}` : ""}`}</button>
        ) : <p className="text-center text-sm text-ink-soft">{t.preview}</p>}
        <p className="text-center text-xs text-ink-soft">{t.secure}</p>
      </form>
      {showBalance && (
        <form onSubmit={checkBalance} className="mt-6 flex flex-wrap items-end gap-2" data-gift-balance>
          <label className="min-w-0 flex-1 text-sm font-semibold text-ink">{t.balanceTitle}
            <input className={`${field} font-mono uppercase`} dir="ltr" placeholder="XXXX-XXXX-XXXX-XXXX" maxLength={24} value={bCode} onChange={(e) => setBCode(e.target.value)} aria-label={t.code} />
          </label>
          <button type="submit" className="btn-secondary" disabled={bCode.replace(/[^A-Za-z0-9]/g, "").length < 16}>{t.check}</button>
          {bResult && <p className="w-full text-sm text-ink" role="status">{bResult}</p>}
        </form>
      )}
    </div>
  );
}
