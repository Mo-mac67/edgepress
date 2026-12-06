import "server-only";
import { checkoutMarker, getPaymentsConfig, supportsPaymentStorage } from "./payments";
import type { Booking } from "./booking-store";

/** Product name of a deposit. It carries the booking reference, so the signed checkout marker binds the
 *  payment to this booking and amount. */
export const depositProduct = (b: Pick<Booking, "id" | "service">) => `Deposit · ${(b.service ?? "Appointment").slice(0, 80)} · #${b.id.slice(0, 8)}`;

export async function depositsAvailable(): Promise<boolean> {
  const cfg = await getPaymentsConfig();
  return !!(cfg.stripeSecretKey && cfg.stripeWebhookSecret && (await supportsPaymentStorage()));
}

/** Starts a Stripe-hosted checkout for a pending booking's deposit; returns the checkout URL. */
export async function depositCheckout(b: Booking, back: URL): Promise<string | null> {
  const cfg = await getPaymentsConfig();
  if (!b.deposit || !cfg.stripeSecretKey) return null;
  const product = depositProduct(b);
  const { amount, currency } = b.deposit;
  const success = new URL(back); success.searchParams.set("booked", b.id.slice(0, 8));
  const params = new URLSearchParams({
    mode: "payment",
    "line_items[0][price_data][currency]": currency,
    "line_items[0][price_data][product_data][name]": product,
    "line_items[0][price_data][unit_amount]": String(amount),
    "line_items[0][quantity]": "1",
    success_url: success.toString(),
    cancel_url: back.toString(),
    customer_email: b.email,
    // Stripe's minimum session lifetime; the booking holds the time a little longer (PENDING_MINUTES).
    expires_at: String(Math.floor(Date.now() / 1000) + 31 * 60),
    "metadata[product]": product,
    "metadata[edgepress_booking]": b.id,
    "metadata[edgepress_checkout]": checkoutMarker({ product, amount, currency }),
  });
  const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.stripeSecretKey}`, "Content-Type": "application/x-www-form-urlencoded", "Idempotency-Key": `ep-deposit-${b.id}` },
    body: params.toString(), redirect: "manual", signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  const session = await res?.json().catch(() => null);
  const url = typeof session?.url === "string" ? URL.parse(session.url) : null;
  if (!res?.ok || !url || url.protocol !== "https:" || url.username || url.password) return null;
  return url.toString();
}

/** Booking id of a paid deposit session, after checking the product name matches that booking. */
export function depositBookingId(session: unknown, product: string): string | null {
  const id = (session as { metadata?: Record<string, unknown> } | null)?.metadata?.edgepress_booking;
  if (typeof id !== "string" || !/^[\w-]{8,120}$/.test(id)) return null;
  return product.endsWith(`· #${id.slice(0, 8)}`) ? id : null;
}
