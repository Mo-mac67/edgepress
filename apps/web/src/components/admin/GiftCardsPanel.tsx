"use client";

import { useEffect, useState } from "react";
import { useAdminLoad } from "./use-admin-load";
import { useAdminUI } from "./ui";
import { Icon } from "./AdminIcon";
import { formatGiftMoney } from "@/lib/giftcard-block";
import { HelpLink } from "./HelpLink";

const t = (s: string) => s;
type Card = {
  id: string; code: string; amount: number; balance: number; currency: string; status: "active" | "void"; source: "stripe" | "admin"; test?: boolean;
  toName?: string; toEmail?: string; fromName?: string; buyerEmail?: string; message?: string; note?: string; emailedTo?: string; emailedAt?: string; createdAt: string;
  history: { at: string; kind: "issue" | "redeem" | "refund" | "void"; amount: number; note?: string; bookingId?: string }[];
};
type Info = { cards: Card[]; total?: number; stats?: { active: number; outstanding: Record<string, number>; soldOnline: number }; owner: boolean; supported: boolean; stripe: { ready: boolean; test: boolean }; email: boolean; accept: boolean; currency: string };

const money = (minor: number, currency: string) => formatGiftMoney(minor, currency, "en");
const toMinor = (s: string) => Math.round(Number(s.replace(",", ".").trim()) * 100);

/**
 * 4.0 Appointments › Gift cards: cards bought on the site (gift card block, Stripe) or issued here; spend them at
 * the counter with the customer's code; the owner can add back, void or email a card again.
 */
export function GiftCardsPanel({ onAccept }: { onAccept: (on: boolean) => Promise<boolean> }) {
  const ui = useAdminUI();
  const [info, setInfo] = useState<Info | null>(null);
  const [filter, setFilter] = useState<"active" | "used" | "void" | "all">("active");
  const [query, setQuery] = useState("");
  const [find, setFind] = useState("");
  const [found, setFound] = useState<Card | null>(null);
  const [spend, setSpend] = useState("");
  const [issue, setIssue] = useState({ amount: "", currency: "", toName: "", toEmail: "", message: "", note: "", send: true });
  const [issued, setIssued] = useState<Card | null>(null);
  const [busy, setBusy] = useState(false);
  // 4.1: the server filters and pages the list; the search waits for a pause in typing.
  const [limit, setLimit] = useState(100);
  const [asked, setAsked] = useState("");
  useEffect(() => { const t = setTimeout(() => setAsked(query.trim()), 300); return () => clearTimeout(t); }, [query]);

  async function load(signal?: AbortSignal) {
    const r = await fetch(`/api/admin/giftcards?filter=${filter}&limit=${limit}${asked ? `&q=${encodeURIComponent(asked)}` : ""}`, { signal }).catch(() => null);
    if (!r?.ok || signal?.aborted) return;
    setInfo(await r.json());
  }
  useAdminLoad(load, `${filter}|${asked}|${limit}`);
  async function post(body: unknown): Promise<{ card?: Card; emailed?: boolean; error?: string } | null> {
    setBusy(true);
    try {
      const r = await fetch("/api/admin/giftcards", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { ui.toast(d.error || t("That did not work"), "error"); return null; }
      return d;
    } finally { setBusy(false); }
  }

  async function lookup(e: React.FormEvent) {
    e.preventDefault();
    const d = await post({ action: "find", code: find });
    setFound(d?.card ?? null); setSpend("");
  }
  async function redeem(card: Card, amountText: string, bookingId?: string) {
    const amount = toMinor(amountText);
    if (!Number.isSafeInteger(amount) || amount <= 0) { ui.toast(t("Enter an amount"), "error"); return; }
    const d = await post({ action: "redeem", id: card.id, amount, ...(bookingId ? { bookingId } : {}) });
    if (d?.card) { ui.toast(`${t("Redeemed")} ${money(amount, card.currency)} · ${t("left")} ${money(d.card.balance, card.currency)}`, "success"); setFound(found?.id === card.id ? d.card : found); setSpend(""); await load(); }
  }
  async function issueCard(e: React.FormEvent) {
    e.preventDefault();
    const amount = toMinor(issue.amount);
    const d = await post({ action: "issue", amount, currency: issue.currency || info?.currency, toName: issue.toName, toEmail: issue.toEmail, message: issue.message, note: issue.note, send: issue.send && !!issue.toEmail });
    if (d?.card) {
      setIssued(d.card); setIssue({ amount: "", currency: issue.currency, toName: "", toEmail: "", message: "", note: "", send: true });
      ui.toast(d.emailed ? t("Gift card issued and emailed") : t("Gift card issued"), "success"); await load();
    }
  }
  async function addBack(card: Card) {
    const v = await ui.prompt({ title: t("Add an amount back to this card"), message: t("For a cancelled appointment or a mistake. Never more than was spent."), label: t("Amount"), placeholder: "25", confirmLabel: t("Add back") });
    if (!v) return;
    const d = await post({ action: "refund", id: card.id, amount: toMinor(v) });
    if (d?.card) { ui.toast(t("Amount added back"), "success"); await load(); }
  }
  async function voidCard(card: Card) {
    if (!(await ui.confirm({ title: t("Void this gift card?"), message: t("It can no longer be used, whatever is left on it. This cannot be undone. Refund the buyer in Stripe if needed."), confirmLabel: t("Void"), danger: true }))) return;
    const d = await post({ action: "void", id: card.id });
    if (d?.card) { ui.toast(t("Gift card voided"), "success"); await load(); }
  }
  async function emailAgain(card: Card) {
    const d = await post({ action: "email", id: card.id });
    if (d) { ui.toast(t("Email sent again"), "success"); await load(); }
  }

  if (!info) return <p className="text-ink-soft">{t("Loading…")}</p>;
  const q = query.trim().toLowerCase();
  const shown = info.cards.filter((c) => (filter === "all" || (filter === "void" ? c.status === "void" : filter === "used" ? c.status === "active" && c.balance === 0 : c.status === "active" && c.balance > 0))
    && (!q || [c.code, c.toName, c.toEmail, c.fromName, c.buyerEmail, c.note].some((x) => x?.toLowerCase().includes(q))));
  const live = info.cards.filter((c) => c.status === "active" && !c.test);
  const outstanding = info.stats?.outstanding ?? live.reduce((m, c) => ({ ...m, [c.currency]: (m[c.currency] ?? 0) + c.balance }), {} as Record<string, number>);

  return (
    <div className="space-y-4" data-testid="giftcards-panel">
      <div className="card space-y-3 p-5">
        <div className="flex flex-wrap items-start gap-4">
          <div className="min-w-0 flex-1">
            <h3 className="flex flex-wrap items-center gap-3 font-semibold">{t("Gift cards")} <HelpLink section="gift-cards" /></h3>
            <p className="text-sm text-ink-soft">{t("Customers buy gift cards with the Gift cards block (paid through Stripe, the code is emailed and shown on the page). You can also issue one here, for a card sold at the counter. Spend a card with the customer's code below.")}</p>
          </div>
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input type="checkbox" checked={info.accept} onChange={async (e) => { const on = e.target.checked; if (await onAccept(on)) setInfo({ ...info, accept: on }); }} />
            {t("Accept gift cards in the booking form")}
          </label>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <span className={`az-state ${info.stripe.ready ? "az-ok" : ""}`}>{info.stripe.ready ? (info.stripe.test ? t("Stripe in test mode: cards bought now are marked Test") : t("Stripe connected: gift cards can be bought online")) : t("Stripe not connected: connect it in Developer › Payments to sell gift cards online")}</span>
          <span className={`az-state ${info.email ? "az-ok" : ""}`}>{info.email ? t("Codes are emailed") : t("No email provider: give the code to the customer yourself")}</span>
          {!info.supported && <span className="az-state">{t("Gift cards need D1, SQLite, PostgreSQL or file storage")}</span>}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="card p-4"><p className="text-xs text-ink-soft">{t("Active cards")}</p><p className="text-2xl font-semibold">{info.stats?.active ?? live.filter((c) => c.balance > 0).length}</p></div>
        <div className="card p-4 lg:col-span-2"><p className="text-xs text-ink-soft">{t("Still to be spent")}</p><p className="text-2xl font-semibold" data-no-translate>{Object.entries(outstanding).map(([cur, n]) => money(n, cur)).join(" · ") || "—"}</p></div>
        <div className="card p-4"><p className="text-xs text-ink-soft">{t("Sold online")}</p><p className="text-2xl font-semibold">{info.stats?.soldOnline ?? info.cards.filter((c) => c.source === "stripe" && !c.test).length}</p></div>
      </div>

      <form className="card space-y-3 p-5" onSubmit={lookup} data-gift-redeem>
        <h3 className="font-semibold">{t("Spend a gift card")}</h3>
        <div className="flex flex-wrap gap-2">
          <input className="field max-w-xs font-mono uppercase" dir="ltr" aria-label={t("Gift card code")} placeholder="XXXX-XXXX-XXXX-XXXX" value={find} onChange={(e) => setFind(e.target.value)} />
          <button type="submit" className="btn-secondary" disabled={busy || find.replace(/[^A-Za-z0-9]/g, "").length < 16}>{t("Find")}</button>
        </div>
        {found && (
          <div className="flex flex-wrap items-end gap-3 rounded-lg border border-line p-3" data-gift-found={found.id}>
            <div className="min-w-0 flex-1 text-sm">
              <p><b data-no-translate>{found.code}</b> {found.test && <span className="az-state">{t("Test")}</span>} {found.status === "void" && <span className="az-state">{t("Void")}</span>}</p>
              <p className="text-ink-soft">{t("Left")}: <b data-no-translate>{money(found.balance, found.currency)}</b> / <span data-no-translate>{money(found.amount, found.currency)}</span></p>
            </div>
            {found.status === "active" && found.balance > 0 && (
              <>
                <label className="text-sm font-semibold">{t("Amount to spend")}<input className="field mt-1 w-32" inputMode="decimal" dir="ltr" value={spend} onChange={(e) => setSpend(e.target.value)} placeholder={(found.balance / 100).toFixed(2)} /></label>
                <button type="button" className="btn-primary" disabled={busy || !spend} onClick={() => void redeem(found, spend)}>{t("Redeem")}</button>
              </>
            )}
          </div>
        )}
      </form>

      {info.owner && (
        <form className="card space-y-3 p-5" onSubmit={issueCard} data-gift-issue>
          <h3 className="font-semibold">{t("Issue a gift card")}</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-sm font-semibold">{t("Amount")}<input className="field mt-1" inputMode="decimal" dir="ltr" required value={issue.amount} onChange={(e) => setIssue({ ...issue, amount: e.target.value })} placeholder="50" /></label>
            <label className="text-sm font-semibold">{t("Currency")}
              <select className="field mt-1" value={issue.currency || info.currency} onChange={(e) => setIssue({ ...issue, currency: e.target.value })}>{["usd", "cad", "eur", "gbp"].map((c) => <option key={c} value={c}>{c.toUpperCase()}</option>)}</select>
            </label>
            <label className="text-sm font-semibold">{t("Recipient's name (optional)")}<input className="field mt-1" maxLength={80} value={issue.toName} onChange={(e) => setIssue({ ...issue, toName: e.target.value })} /></label>
            <label className="text-sm font-semibold">{t("Recipient's email (optional)")}<input className="field mt-1" type="email" dir="ltr" maxLength={120} value={issue.toEmail} onChange={(e) => setIssue({ ...issue, toEmail: e.target.value })} /></label>
            <label className="text-sm font-semibold sm:col-span-2">{t("Message in the email (optional)")}<input className="field mt-1" maxLength={300} value={issue.message} onChange={(e) => setIssue({ ...issue, message: e.target.value })} /></label>
            <label className="text-sm font-semibold sm:col-span-3">{t("Private note (only you see it)")}<input className="field mt-1" maxLength={200} value={issue.note} onChange={(e) => setIssue({ ...issue, note: e.target.value })} placeholder={t("Paid in cash at the counter")} /></label>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={issue.send && info.email} disabled={!info.email || !issue.toEmail} onChange={(e) => setIssue({ ...issue, send: e.target.checked })} />{t("Email it to the recipient")}</label>
            <span className="grow" />
            <button type="submit" className="btn-primary" disabled={busy || !issue.amount || !info.supported}><Icon name="gift" size={16} />{t("Issue")}</button>
          </div>
          {issued && <p className="rounded-lg bg-accent-soft p-3 text-sm" role="status">{t("New gift card")}: <b className="select-all font-mono" data-no-translate data-gift-issued>{issued.code}</b> · <span data-no-translate>{money(issued.amount, issued.currency)}</span></p>}
        </form>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="az-seg az-seg-text" role="group" aria-label={t("Show")}>
          {(["active", "used", "void", "all"] as const).map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>{f === "active" ? t("Active") : f === "used" ? t("Used up") : f === "void" ? t("Void") : t("All")}</button>
          ))}
        </div>
        <input className="field max-w-xs" aria-label={t("Search gift cards")} placeholder={t("Search code, name or email")} value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      {shown.length === 0 && <p className="card p-6 text-ink-soft">{t("No gift cards here yet.")}</p>}
      <ul className="space-y-3">
        {shown.map((c) => (
          <li key={c.id} className="card p-5" data-gift={c.id}>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <b className="font-mono" data-no-translate dir="ltr">{c.code}</b>
              {c.test && <span className="az-state">{t("Test")}</span>}
              {c.status === "void" && <span className="az-state">{t("Void")}</span>}
              <span className="text-xs text-ink-soft">{c.source === "stripe" ? t("Bought online") : t("Issued here")} · <span data-no-translate>{c.createdAt.slice(0, 10)}</span></span>
              <span className="ms-auto text-lg font-semibold" data-no-translate>{money(c.balance, c.currency)}<span className="text-sm font-normal text-ink-soft"> / {money(c.amount, c.currency)}</span></span>
            </div>
            <p className="mt-1 text-sm text-ink-soft" data-no-translate>{[c.toName && `→ ${c.toName}`, c.toEmail, c.fromName && `${c.fromName}`, c.buyerEmail && c.buyerEmail !== c.toEmail ? c.buyerEmail : ""].filter(Boolean).join(" · ")}</p>
            {c.note && <p className="mt-1 text-sm" data-no-translate>{c.note}</p>}
            <details className="mt-2 text-sm">
              <summary className="cursor-pointer text-ink-soft">{t("History")}</summary>
              <ul className="mt-2 space-y-1">
                {c.history.map((h, i) => (
                  <li key={i} className="flex flex-wrap gap-2"><span className="text-ink-soft" data-no-translate>{h.at.slice(0, 16).replace("T", " ")}</span><span>{h.kind === "issue" ? t("Issued") : h.kind === "redeem" ? t("Spent") : h.kind === "refund" ? t("Added back") : t("Voided")}</span><b data-no-translate>{money(h.amount, c.currency)}</b>{h.note && <span className="text-ink-soft" data-no-translate>{h.note}</span>}</li>
                ))}
              </ul>
      {info.cards.length < (info.total ?? 0) && <button type="button" className="btn-secondary" data-testid="giftcards-more" onClick={() => setLimit((n) => n + 100)}>{t("Show more")} <span data-no-translate>({info.cards.length}/{info.total})</span></button>}
            </details>
            <div className="mt-3 flex flex-wrap gap-2">
              {c.status === "active" && c.balance > 0 && <button type="button" className="btn-secondary text-sm" disabled={busy} onClick={async () => { const v = await ui.prompt({ title: t("Spend from this card"), label: t("Amount"), placeholder: (c.balance / 100).toFixed(2), confirmLabel: t("Redeem") }); if (v) await redeem(c, v); }}>{t("Redeem")}</button>}
              {info.owner && c.status === "active" && c.balance < c.amount && <button type="button" className="btn-secondary text-sm" disabled={busy} onClick={() => void addBack(c)}>{t("Add back")}</button>}
              {info.owner && c.status === "active" && (c.toEmail || c.buyerEmail) && info.email && <button type="button" className="btn-secondary text-sm" disabled={busy} onClick={() => void emailAgain(c)}><Icon name="mail" size={14} />{c.emailedAt ? t("Email again") : t("Email the code")}</button>}
              {info.owner && c.status === "active" && <button type="button" className="btn-secondary text-sm" disabled={busy} onClick={() => void voidCard(c)}>{t("Void")}</button>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
