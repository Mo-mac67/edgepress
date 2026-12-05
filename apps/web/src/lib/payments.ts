import "server-only";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { readAppendLog } from "./append-log";
import { appSecret, safeEqual } from "./security";
import { secretRing } from "@edgepress/core/document-crypto";
import { isStaging } from "./staging";
import { atomicUpdate, getKV, readJsonDoc, readJsonDocsByPrefix, writeJsonDoc } from "./storage";

/**
 * Stripe payments via HOSTED Checkout — the buyer pays on stripe.com, so card
 * data never touches EdgePress. BYOK: the owner pastes their own Stripe keys
 * (or sets STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET env vars). Everything is
 * plain fetch against the Stripe API — no SDK, Workers-safe.
 */

export interface PaymentsConfig {
  stripeSecretKey?: string;
  stripeWebhookSecret?: string;
}

export interface Order {
  id: string;
  sessionId: string;
  product: string;
  /** Minor units (cents). */
  amount: number;
  currency: string;
  email?: string;
  status: "paid";
  createdAt: string;
}

const CONFIG_KEY = "payments.json";
const ORDERS_KEY = "orders.json";
const ORDER_PREFIX = "order-item-";
const PAID_ORDERS_KEY = "orders-paid-v2.json";
const NOTIFIABLE_ORDER_PREFIX = "order-paid-v3-";
export const PAYMENT_CURRENCIES = ["usd", "cad", "eur", "gbp"] as const;

export async function supportsPaymentStorage(): Promise<boolean> {
  const store = await getKV();
  return !store || typeof store.compareAndSwap === "function";
}

export async function getPaymentsConfig(): Promise<PaymentsConfig> {
  const cfg = await readJsonDoc<PaymentsConfig>(CONFIG_KEY, {});
  const out = {
    stripeSecretKey: cfg.stripeSecretKey || process.env.STRIPE_SECRET_KEY || undefined,
    stripeWebhookSecret: cfg.stripeWebhookSecret || process.env.STRIPE_WEBHOOK_SECRET || undefined,
  };
  // A staging copy never takes real payments. 4.1: Stripe's test mode works there (test keys only), so a
  // rehearsal can pay with test cards from start to finish.
  if (isStaging() && !/^(sk|rk)_test_/.test(out.stripeSecretKey ?? "")) return {};
  return out;
}
export async function savePaymentsConfig(patch: PaymentsConfig): Promise<void> {
  const cur = await readJsonDoc<PaymentsConfig>(CONFIG_KEY, {});
  // Empty string clears a key; undefined keeps the stored one (masked round-trip).
  const next: PaymentsConfig = { ...cur };
  if (patch.stripeSecretKey !== undefined) next.stripeSecretKey = patch.stripeSecretKey || undefined;
  if (patch.stripeWebhookSecret !== undefined) next.stripeWebhookSecret = patch.stripeWebhookSecret || undefined;
  await writeJsonDoc(CONFIG_KEY, next);
}

type PaidOrderRecord = { order: Order; notificationPending: boolean };
type NewOrder = Omit<Order, "id" | "createdAt" | "status">;

function paidOrderKey(sessionId: string): string {
  return NOTIFIABLE_ORDER_PREFIX + createHash("sha256").update(sessionId).digest("hex") + ".json";
}

async function previousOrders(): Promise<Order[]> {
  const [legacy, previous] = await Promise.all([
    readAppendLog<Order>(ORDERS_KEY, ORDER_PREFIX),
    readJsonDoc<Order[]>(PAID_ORDERS_KEY, []),
  ]);
  return [...legacy, ...previous];
}

export async function getOrders(): Promise<Order[]> {
  const [previous, current] = await Promise.all([
    previousOrders(),
    readJsonDocsByPrefix<PaidOrderRecord>(NOTIFIABLE_ORDER_PREFIX),
  ]);
  const unique = new Map([...previous, ...current.map(record => record.value.order)].map(order => [order.sessionId, order]));
  return [...unique.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

async function savePaidOrder(input: NewOrder): Promise<{ record: PaidOrderRecord; created: boolean } | null> {
  const key = paidOrderKey(input.sessionId);
  const existing = await readJsonDoc<PaidOrderRecord | null>(key, null);
  if (existing) return { record: existing, created: false };

  // Orders created before the durable notification marker are already recorded.
  if ((await previousOrders()).some(order => order.sessionId === input.sessionId)) return null;
  const order: Order = { ...input, id: randomUUID(), status: "paid", createdAt: new Date().toISOString() };
  const record: PaidOrderRecord = { order, notificationPending: true };
  return atomicUpdate<PaidOrderRecord | null, { record: PaidOrderRecord; created: boolean }>(key, null, current =>
    current ? { result: { record: current, created: false } } : { next: record, result: { record, created: true } }
  );
}

/** Returns the order only on its first successful registration. */
export async function recordOrder(input: NewOrder): Promise<Order | null> {
  const saved = await savePaidOrder(input);
  return saved?.created ? saved.record.order : null;
}

/** A Stripe retry can enqueue the same order again until the queue write is durable. */
export async function recordOrderForNotification(input: NewOrder): Promise<Order | null> {
  const saved = await savePaidOrder(input);
  return saved?.record.notificationPending ? saved.record.order : null;
}

export async function markOrderNotificationQueued(sessionId: string): Promise<void> {
  await atomicUpdate<PaidOrderRecord | null, undefined>(paidOrderKey(sessionId), null, current => {
    if (!current) throw new Error("Paid order disappeared before notification was queued");
    if (!current.notificationPending) return { result: undefined };
    return { next: { ...current, notificationPending: false }, result: undefined };
  });
}

type CheckoutPrice = Pick<Order, "product" | "amount" | "currency">;

/** Associates a Stripe session with this installation and its server-selected price. */
const checkoutSecrets = (): string[] => {
  const ring = secretRing(process.env.EDGEPRESS_CHECKOUT_SECRET);
  return ring.length ? ring : [appSecret()];
};
const markerWith = (secret: string, { product, amount, currency }: CheckoutPrice) =>
  createHmac("sha256", secret).update(JSON.stringify(["stripe-checkout-v1", product, amount, currency])).digest("hex");
/** Associates a Stripe session with this installation and its server-selected price. Signed with the newest
 *  checkout secret; verified against every secret in the ring, so key rotation never drops a delayed payment. */
export function checkoutMarker(price: CheckoutPrice): string {
  return markerWith(checkoutSecrets()[0], price);
}
const markerMatches = (marker: string, price: CheckoutPrice) => checkoutSecrets().some((secret) => safeEqual(marker, markerWith(secret, price)));

export function paidCheckoutOrder(value: unknown): Omit<Order, "id" | "createdAt" | "status"> | null {
  if (!value || typeof value !== "object") return null;
  const session = value as Record<string, unknown>;
  if (session.object !== "checkout.session" || session.mode !== "payment" || session.payment_status !== "paid") return null;

  const id = session.id;
  const amount = session.amount_total;
  const currency = session.currency;
  const metadata = session.metadata as Record<string, unknown> | null | undefined;
  const product = metadata?.product;
  const marker = metadata?.edgepress_checkout;
  if (typeof id !== "string" || !/^cs_[A-Za-z0-9_]{1,200}$/.test(id) ||
      typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 50 || amount > 99_999_999 ||
      typeof currency !== "string" || !PAYMENT_CURRENCIES.some(supported => supported === currency) ||
      typeof product !== "string" || !product.trim() || product.length > 120 ||
      typeof marker !== "string" || !/^[a-f0-9]{64}$/.test(marker) ||
      !markerMatches(marker, { product, amount, currency })) return null;

  const email = (session.customer_details as { email?: unknown } | null | undefined)?.email;
  return { sessionId: id, product, amount, currency, ...(typeof email === "string" && email.length <= 254 ? { email } : {}) };
}

/**
 * Verifies a Stripe webhook signature header ("t=...,v1=...") against the raw
 * body: v1 = HMAC-SHA256(secret, `${t}.${payload}`), timestamp within
 * tolerance. Pure — unit-tested with a synthetic secret.
 */
export function verifyStripeSignature(payload: string, header: string, secret: string, nowSec = Math.floor(Date.now() / 1000), toleranceSec = 300): boolean {
  const entries = header.split(",").map(entry => entry.trim());
  const timestamps = entries.filter(entry => entry.startsWith("t="));
  if (timestamps.length !== 1 || !/^t=\d{1,12}$/.test(timestamps[0])) return false;
  const t = Number(timestamps[0].slice(2));
  if (Math.abs(nowSec - t) > toleranceSec) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${payload}`).digest();
  return entries.some(entry => /^v1=[a-f0-9]{64}$/.test(entry) &&
    timingSafeEqual(expected, Buffer.from(entry.slice(3), "hex")));
}
