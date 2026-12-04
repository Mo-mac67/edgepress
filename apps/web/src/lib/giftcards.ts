import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { atomicUpdate, readJsonDoc, readJsonDocsByPrefix } from "./storage";
import { PAYMENT_CURRENCIES, supportsPaymentStorage } from "./payments";
import { formatGiftMoney } from "./giftcard-block";

/**
 * 4.0 gift cards. A card has a code (16 letters and digits, e.g. "K7QM-3XRT-9PWD-HB4N"), an amount and what is
 * left of it. Customers buy them through Stripe Checkout (the gift card block); the owner can also issue one (sold
 * at the counter). They are spent at the counter (Appointments › Gift cards › Redeem) or, when the owner allows it,
 * by entering the code when booking online: a card that covers the deposit pays it.
 *
 * One private document per card (encrypted at rest), named after a hash of the code, so a code is found without a
 * list and every change of the balance is atomic (two redemptions at once can never spend more than is left).
 */
export interface GiftCardEvent {
  at: string;
  kind: "issue" | "redeem" | "refund" | "void";
  /** Minor units (cents). */
  amount: number;
  note?: string;
  bookingId?: string;
}
export interface GiftCard {
  id: string;
  code: string;
  /** Minor units (cents). */
  amount: number;
  balance: number;
  currency: string;
  status: "active" | "void";
  source: "stripe" | "admin";
  /** Bought while Stripe was in test mode: not real money. */
  test?: boolean;
  sessionId?: string;
  buyerEmail?: string;
  toName?: string;
  toEmail?: string;
  fromName?: string;
  message?: string;
  locale: string;
  note?: string;
  emailedTo?: string;
  emailedAt?: string;
  createdAt: string;
  history: GiftCardEvent[];
}

const PREFIX = "giftcard-item-";
const SESSION_PREFIX = "giftcard-session-";
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O or 1/I
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const GIFT_MIN = 500; // 5.00
export const GIFT_MAX = 100_000; // 1,000.00

const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 32);
const keyOf = (id: string) => `${PREFIX}${id}.json`;

/** A new random code (80 bits): 16 characters in groups of four. */
export function newGiftCode(): string {
  const bytes = randomBytes(16);
  const chars = [...bytes].map((b) => ALPHABET[b & 31]).join("");
  return chars.match(/.{4}/g)!.join("-");
}

/** "k7qm 3xrt-9pwd hb4n" → "K7QM-3XRT-9PWD-HB4N", or "" when it cannot be a code. */
export function normalizeGiftCode(raw: unknown): string {
  const s = String(raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (s.length !== 16 || [...s].some((c) => !ALPHABET.includes(c))) return "";
  return s.match(/.{4}/g)!.join("-");
}

export const giftCardId = (code: string) => sha(`gift:${code}`);
export const lastFour = (code: string) => code.slice(-4);

/** Amounts in minor units: 1234 → "12.34 CAD" (admin and emails format with Intl). */
export function formatMoney(minor: number, currency: string, locale = "en"): string {
  return formatGiftMoney(minor, currency, locale);
}

/** The Stripe product name of a gift card. Signed with the amount by the checkout marker. */
export const giftProduct = (amount: number, currency: string) => `Gift card · ${(amount / 100).toFixed(2)} ${currency.toUpperCase()}`;

export async function giftCardsSupported(): Promise<boolean> {
  return supportsPaymentStorage();
}

export async function getGiftCard(code: unknown): Promise<GiftCard | null> {
  const c = normalizeGiftCode(code);
  return c ? getGiftCardById(giftCardId(c)) : null;
}
export async function getGiftCardById(id: string): Promise<GiftCard | null> {
  if (!/^[a-f0-9]{32}$/.test(id)) return null;
  return readJsonDoc<GiftCard | null>(keyOf(id), null);
}
export async function listGiftCards(): Promise<GiftCard[]> {
  return (await readJsonDocsByPrefix<GiftCard>(PREFIX)).map((d) => d.value).filter(Boolean).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

type IssueInput = {
  amount: number; currency: string; source: GiftCard["source"]; locale?: string; test?: boolean; sessionId?: string;
  buyerEmail?: string; toName?: string; toEmail?: string; fromName?: string; message?: string; note?: string;
};

function clean(input: IssueInput): Omit<GiftCard, "id" | "code" | "createdAt" | "history" | "balance" | "status"> {
  const amount = Math.round(Number(input.amount));
  const currency = String(input.currency ?? "").toLowerCase();
  if (!Number.isSafeInteger(amount) || amount < GIFT_MIN || amount > GIFT_MAX) throw new Error(`A gift card is between ${GIFT_MIN / 100} and ${GIFT_MAX / 100}`);
  if (!PAYMENT_CURRENCIES.some((c) => c === currency)) throw new Error("Unsupported currency");
  const email = (v: unknown) => { const s = String(v ?? "").trim().toLowerCase().slice(0, 120); return s && EMAIL_RE.test(s) ? s : undefined; };
  const text = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n) || undefined;
  if (input.toEmail && !email(input.toEmail)) throw new Error("Enter a valid email for the recipient");
  return {
    amount, currency, source: input.source, locale: /^[a-z]{2}$/.test(String(input.locale)) ? String(input.locale) : "en",
    ...(input.test ? { test: true } : {}), ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    ...(email(input.buyerEmail) ? { buyerEmail: email(input.buyerEmail) } : {}), ...(email(input.toEmail) ? { toEmail: email(input.toEmail) } : {}),
    ...(text(input.toName, 80) ? { toName: text(input.toName, 80) } : {}), ...(text(input.fromName, 80) ? { fromName: text(input.fromName, 80) } : {}),
    ...(input.message ? { message: String(input.message).trim().slice(0, 300) } : {}), ...(text(input.note, 200) ? { note: text(input.note, 200) } : {}),
  };
}

async function create(fields: ReturnType<typeof clean>, code = newGiftCode()): Promise<GiftCard> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const id = giftCardId(code);
    const now = new Date().toISOString();
    const card: GiftCard = { ...fields, id, code, balance: fields.amount, status: "active", createdAt: now, history: [{ at: now, kind: "issue", amount: fields.amount }] };
    const made = await atomicUpdate<GiftCard | null, boolean>(keyOf(id), null, (cur) => (cur ? { result: false } : { next: card, result: true }));
    if (made) return card;
    code = newGiftCode(); // 1 in 2^80: a code already in use
  }
  throw new Error("Could not create a gift card");
}

/** The owner issues a card (sold at the counter, a prize, a replacement). */
export async function issueGiftCard(input: Omit<IssueInput, "source" | "sessionId" | "test">): Promise<GiftCard> {
  if (!(await giftCardsSupported())) throw new Error("Gift cards need D1, SQLite, PostgreSQL or file storage");
  return create(clean({ ...input, source: "admin" }));
}

/**
 * A paid Stripe session becomes one card, however often Stripe reports it: the session's record keeps the code,
 * so a retry finds the same card (and writes it if the first attempt stopped half way).
 */
export async function issueGiftCardForSession(input: Omit<IssueInput, "source"> & { sessionId: string }): Promise<{ card: GiftCard; created: boolean }> {
  const fields = clean({ ...input, source: "stripe" });
  const sKey = `${SESSION_PREFIX}${sha(input.sessionId)}.json`;
  const fresh = newGiftCode();
  const chosen = await atomicUpdate<{ code: string } | null, string>(sKey, null, (cur) => (cur ? { result: cur.code } : { next: { code: fresh }, result: fresh }));
  const existing = await getGiftCardById(giftCardId(chosen));
  if (existing) return { card: existing, created: false };
  const id = giftCardId(chosen);
  const now = new Date().toISOString();
  const card: GiftCard = { ...fields, id, code: chosen, balance: fields.amount, status: "active", createdAt: now, history: [{ at: now, kind: "issue", amount: fields.amount }] };
  const created = await atomicUpdate<GiftCard | null, boolean>(keyOf(id), null, (cur) => (cur ? { result: false } : { next: card, result: true }));
  return { card: created ? card : (await getGiftCardById(id))!, created };
}

/** The card bought in this Stripe session, once the payment is recorded (the thank-you message shows the code). */
export async function giftCardForSession(sessionId: string): Promise<GiftCard | null> {
  if (!/^cs_[A-Za-z0-9_]{1,200}$/.test(sessionId)) return null;
  const s = await readJsonDoc<{ code: string } | null>(`${SESSION_PREFIX}${sha(sessionId)}.json`, null);
  return s ? getGiftCardById(giftCardId(s.code)) : null;
}

export type GiftChange = { ok: true; card: GiftCard } | { ok: false; error: string };

function change(id: string, apply: (c: GiftCard) => GiftCard | string): Promise<GiftChange> {
  if (!/^[a-f0-9]{32}$/.test(id)) return Promise.resolve({ ok: false, error: "Unknown gift card" });
  return atomicUpdate<GiftCard | null, GiftChange>(keyOf(id), null, (cur) => {
    if (!cur) return { result: { ok: false, error: "Unknown gift card" } };
    const next = apply(cur);
    return typeof next === "string" ? { result: { ok: false, error: next } } : { next, result: { ok: true, card: next } };
  });
}
const minor = (v: unknown) => { const n = Math.round(Number(v)); return Number.isSafeInteger(n) && n > 0 ? n : 0; };
const ev = (e: Omit<GiftCardEvent, "at">): GiftCardEvent => ({ at: new Date().toISOString(), ...e, ...(e.note ? { note: String(e.note).slice(0, 200) } : {}) });

/** Spends part of a card. Never more than is left, never on a void card. */
export function redeemGiftCard(id: string, amount: unknown, opts: { note?: string; bookingId?: string } = {}): Promise<GiftChange> {
  const n = minor(amount);
  if (!n) return Promise.resolve({ ok: false, error: "Enter an amount" });
  return change(id, (c) => c.status !== "active" ? "This gift card is no longer valid" : n > c.balance ? `Only ${formatMoney(c.balance, c.currency)} is left on this card` :
    { ...c, balance: c.balance - n, history: [...c.history, ev({ kind: "redeem", amount: n, note: opts.note, bookingId: opts.bookingId })].slice(-200) });
}

/** Puts an amount back (a cancelled appointment, a mistake). Never above the card's original amount. */
export function refundGiftCard(id: string, amount: unknown, opts: { note?: string; bookingId?: string } = {}): Promise<GiftChange> {
  const n = minor(amount);
  if (!n) return Promise.resolve({ ok: false, error: "Enter an amount" });
  return change(id, (c) => c.status !== "active" ? "This gift card is no longer valid" : c.balance + n > c.amount ? "That is more than was spent from this card" :
    { ...c, balance: c.balance + n, history: [...c.history, ev({ kind: "refund", amount: n, note: opts.note, bookingId: opts.bookingId })].slice(-200) });
}

export function voidGiftCard(id: string, note?: string): Promise<GiftChange> {
  return change(id, (c) => c.status === "void" ? "Already void" : { ...c, status: "void", history: [...c.history, ev({ kind: "void", amount: c.balance, note })] });
}

export function markGiftCardEmailed(id: string, to: string): Promise<GiftChange> {
  return change(id, (c) => ({ ...c, emailedTo: to, emailedAt: new Date().toISOString() }));
}

/** What a visitor may learn from a code: what is left and whether it can be used. Nothing about who bought it. */
export async function giftCardBalance(code: unknown): Promise<{ balance: number; currency: string; active: boolean } | null> {
  const c = await getGiftCard(code);
  return c ? { balance: c.balance, currency: c.currency, active: c.status === "active" && c.balance > 0 } : null;
}

/** The card's details for a Stripe Checkout session (gift card block). Pure. */
export function giftCheckoutMetadata(input: { toName?: string; toEmail?: string; fromName?: string; message?: string; locale: string }): Record<string, string> {
  const m: Record<string, string> = { "metadata[edgepress_giftcard]": "1", "metadata[gift_locale]": input.locale };
  if (input.toName) m["metadata[gift_to_name]"] = input.toName.slice(0, 80);
  if (input.toEmail) m["metadata[gift_to_email]"] = input.toEmail.slice(0, 120);
  if (input.fromName) m["metadata[gift_from]"] = input.fromName.slice(0, 80);
  if (input.message) m["metadata[gift_message]"] = input.message.slice(0, 300);
  return m;
}

/** The gift card details of a paid session that was started by a gift card block, or null. */
export function giftFromSession(session: unknown, order: { product: string; amount: number; currency: string; sessionId: string; email?: string }): (Omit<IssueInput, "source"> & { sessionId: string }) | null {
  const s = session as { metadata?: Record<string, unknown>; livemode?: unknown } | null;
  const md = s?.metadata ?? {};
  if (md.edgepress_giftcard !== "1" || order.product !== giftProduct(order.amount, order.currency)) return null;
  const str = (k: string) => (typeof md[k] === "string" ? (md[k] as string) : undefined);
  return {
    amount: order.amount, currency: order.currency, sessionId: order.sessionId, locale: str("gift_locale"), test: s?.livemode === false,
    buyerEmail: order.email, toName: str("gift_to_name"), toEmail: EMAIL_RE.test(str("gift_to_email") ?? "") ? str("gift_to_email") : undefined, fromName: str("gift_from"), message: str("gift_message"),
  };
}
