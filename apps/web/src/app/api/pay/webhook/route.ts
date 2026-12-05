import { logAudit } from "@/lib/audit-store";
import { confirmBookingDeposit, getBooking } from "@/lib/booking-store";
import { sendBookingMail } from "@/lib/booking-mail";
import { depositBookingId } from "@/lib/booking-deposit";
import { NextResponse } from "next/server";
import { recordUnmatched } from "@/lib/unmatched-payments";
import { getPaymentsConfig, markOrderNotificationQueued, paidCheckoutOrder, recordOrderForNotification, verifyStripeSignature } from "@/lib/payments";
import { readBoundedBody, RequestBodyTooLarge } from "@/lib/request-body";
import { isSandbox } from "@/lib/sandbox";
import { enqueueWebhook, runWebhookQueue } from "@/lib/webhooks";
import { giftFromSession, issueGiftCardForSession } from "@/lib/giftcards";
import { sendGiftCardMail } from "@/lib/giftcard-mail";

/** Runs work after the response on Cloudflare (waitUntil); elsewhere lets it continue unawaited. */
async function inBackground(work: Promise<unknown>): Promise<void> {
  const safe = work.catch((e) => console.error("[edgepress] background webhook delivery failed:", e instanceof Error ? e.message : e));
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    getCloudflareContext().ctx.waitUntil(safe);
  } catch { void safe; }
}

export const dynamic = "force-dynamic";

/** Stripe can report a paid session at checkout or after delayed settlement. */
export async function POST(request: Request) {
  if (isSandbox()) return NextResponse.json({ error: "Payments are disabled in the sandbox" }, { status: 503 });
  const sig = request.headers.get("stripe-signature") ?? "";
  if (!sig || sig.length > 4096) return NextResponse.json({ error: "Bad signature" }, { status: 400 });

  const cfg = await getPaymentsConfig();
  if (!cfg.stripeWebhookSecret) return NextResponse.json({ error: "Webhook not configured" }, { status: 503 });

  let payload: string;
  try {
    // Preserve the exact text of Stripe's signed payload.
    payload = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await readBoundedBody(request, 256 * 1024));
  } catch (error) {
    return NextResponse.json({ error: "Invalid webhook body" }, { status: error instanceof RequestBodyTooLarge ? 413 : 400 });
  }
  if (!verifyStripeSignature(payload, sig, cfg.stripeWebhookSecret)) {
    return NextResponse.json({ error: "Bad signature" }, { status: 400 });
  }

  let event: { type?: unknown; data?: { object?: unknown } };
  try {
    event = JSON.parse(payload);
  } catch {
    return NextResponse.json({ error: "Invalid webhook body" }, { status: 400 });
  }
  if (event?.type === "checkout.session.completed" || event?.type === "checkout.session.async_payment_succeeded") {
    const input = paidCheckoutOrder(event.data?.object);
    if (!input) {
      // Signed by Stripe but not matched to this site's checkout (e.g. foreign session, missing secret after a
      // rotation). Keep it for reconciliation instead of silently dropping a paid session.
      const session = event.data?.object as { id?: unknown; amount_total?: unknown; currency?: unknown; payment_status?: unknown; customer_details?: { email?: unknown } } | undefined;
      if (session?.payment_status === "paid") {
        const detail = `${String(session.id).slice(0, 80)} ${String(session.amount_total)} ${String(session.currency).slice(0, 8)}`;
        console.error("[edgepress] paid Stripe session could not be matched to a checkout:", detail);
        await logAudit({ action: "payment_unmatched", role: null, detail }).catch(() => {});
        // Durable record the owner sees in the admin until reviewed. If it cannot be stored, ask Stripe to retry.
        try {
          await recordUnmatched({ sessionId: String(session.id).slice(0, 120), amount: typeof session.amount_total === "number" ? session.amount_total : null, currency: String(session.currency ?? "").slice(0, 8), email: typeof session.customer_details?.email === "string" ? session.customer_details.email.slice(0, 200) : undefined });
        } catch {
          return NextResponse.json({ error: "Could not record payment" }, { status: 503 });
        }
      }
      return NextResponse.json({ received: true });
    }
    const order = await recordOrderForNotification(input).catch(() => undefined);
    if (order === undefined) return NextResponse.json({ error: "Could not record payment" }, { status: 503 });
    // 4.0: a gift card bought with the gift card block (once per session, whatever Stripe resends).
    const gift = giftFromSession(event.data?.object, input);
    if (gift) {
      let issued: Awaited<ReturnType<typeof issueGiftCardForSession>>;
      try { issued = await issueGiftCardForSession(gift); }
      catch { return NextResponse.json({ error: "Could not record the gift card" }, { status: 503 }); }
      if (!issued.card.emailedAt) await inBackground(sendGiftCardMail(issued.card.id));
    }
    const bookingId = depositBookingId(event.data?.object, input.product);
    if (bookingId) {
      let confirmed: boolean;
      try { confirmed = await confirmBookingDeposit(bookingId, input.sessionId, input.amount); }
      catch { return NextResponse.json({ error: "Could not confirm booking" }, { status: 503 }); }
      if (confirmed) {
        const booking = await getBooking(bookingId);
        if (booking) await inBackground(sendBookingMail(booking, "confirmation"));
      } else {
        // Paid, but the time was taken after the hold expired: keep it for the owner to refund or rebook.
        await logAudit({ action: "booking_deposit_conflict", role: null, detail: `${bookingId} ${input.sessionId}` }).catch(() => {});
        await recordUnmatched({ sessionId: input.sessionId, amount: input.amount, currency: input.currency, email: input.email }).catch(() => {});
      }
    }
    if (order) {
      let queued: boolean;
      try {
        queued = await enqueueWebhook("order.paid", { order }, order.id);
        await markOrderNotificationQueued(order.sessionId);
      } catch {
        // Ask Stripe to retry. The saved order still marks a pending notification.
        return NextResponse.json({ error: "Could not queue payment notification" }, { status: 503 });
      }
      // Deliver after responding: Stripe only needs to know the order is stored.
      if (queued) await inBackground(runWebhookQueue());
    }
  }
  return NextResponse.json({ received: true });
}
