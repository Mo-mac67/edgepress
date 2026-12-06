import { NextResponse } from "next/server";
import { getRole, hasAdminTab } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { getBooking, getBookingConfig, markBookingGiftSpent } from "@/lib/booking-store";
import { getPaymentsConfig } from "@/lib/payments";
import { getGiftCard, getGiftCardById, giftCardsSupported, issueGiftCard, lastFour, listGiftCards, redeemGiftCard, refundGiftCard, voidGiftCard, type GiftCard } from "@/lib/giftcards";
import { sendGiftCardMail } from "@/lib/giftcard-mail";
import { emailApiKey } from "@/lib/outbound";

export const dynamic = "force-dynamic";

/** Team members see the last four characters only: the customer shows the full code at the counter. */
const view = (c: GiftCard, owner: boolean) => (owner ? c : { ...c, code: `••••-••••-••••-${lastFour(c.code)}`, buyerEmail: undefined, toEmail: undefined });

/** 4.0 Appointments › Gift cards: list, find by code, redeem (team with Appointments); issue, add back, void, email (owner).
 *  4.1: the list is filtered, searched and cut to `limit` (newest first) here, with the totals counted over every
 *  card, so a shop with thousands of cards sends a page, not all of them. */
export async function GET(req: Request) {
  if (!(await hasAdminTab("booking"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const owner = (await getRole()) === "super";
  const p = new URL(req.url).searchParams;
  const filter = ["active", "used", "void"].includes(p.get("filter") ?? "") ? p.get("filter") : "all";
  const q = (p.get("q") ?? "").trim().toLowerCase().slice(0, 80);
  const limit = Math.min(1000, Math.max(1, Number(p.get("limit")) || 100));
  const [cards, pay, cfg] = await Promise.all([listGiftCards(), getPaymentsConfig(), getBookingConfig()]);
  const match = cards.filter((c) => (filter === "all" || (filter === "void" ? c.status === "void" : filter === "used" ? c.status === "active" && c.balance === 0 : c.status === "active" && c.balance > 0))
    && (!q || [owner ? c.code : c.code.slice(-4), c.toName, c.fromName, c.note, ...(owner ? [c.toEmail, c.buyerEmail] : [])].some((x) => x?.toLowerCase().includes(q))));
  const live = cards.filter((c) => c.status === "active" && !c.test);
  const stats = {
    active: live.filter((c) => c.balance > 0).length,
    outstanding: live.reduce((m, c) => ({ ...m, [c.currency]: (m[c.currency] ?? 0) + c.balance }), {} as Record<string, number>),
    soldOnline: cards.filter((c) => c.source === "stripe" && !c.test).length,
  };
  return NextResponse.json({
    cards: match.slice(0, limit).map((c) => view(c, owner)), total: match.length, stats, owner,
    supported: await giftCardsSupported(),
    stripe: { ready: !!(pay.stripeSecretKey && pay.stripeWebhookSecret), test: !!pay.stripeSecretKey?.startsWith("sk_test_") },
    email: !!(emailApiKey() && process.env.LEAD_NOTIFY_FROM),
    accept: cfg.giftCards === true, currency: cfg.depositCurrency ?? "usd",
  });
}

export async function POST(req: Request) {
  if (!(await hasAdminTab("booking"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const role = await getRole();
  const owner = role === "super";
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const ownerOnly = () => NextResponse.json({ error: "Only the owner can do this" }, { status: 403 });
  const fail = (error: string, status = 422) => NextResponse.json({ error }, { status });
  const id = typeof b.id === "string" ? b.id : "";
  switch (b.action) {
    case "find": {
      const c = await getGiftCard(b.code);
      return c ? NextResponse.json({ card: view(c, owner) }) : fail("No gift card has this code", 404);
    }
    case "redeem": {
      const bookingId = typeof b.bookingId === "string" && (await getBooking(b.bookingId)) ? b.bookingId : undefined;
      const r = await redeemGiftCard(id, b.amount, { note: typeof b.note === "string" ? b.note : undefined, bookingId });
      if (!r.ok) return fail(r.error);
      if (bookingId) await markBookingGiftSpent(bookingId, Math.round(Number(b.amount)));
      await logAudit({ action: "giftcard_redeem", role, detail: `…${lastFour(r.card.code)} ${b.amount} ${r.card.currency}${bookingId ? ` booking ${bookingId}` : ""}` });
      return NextResponse.json({ card: view(r.card, owner) });
    }
    case "issue": {
      if (!owner) return ownerOnly();
      try {
        const card = await issueGiftCard({ amount: Number(b.amount), currency: String(b.currency ?? ""), toName: b.toName as string, toEmail: b.toEmail as string, fromName: b.fromName as string, message: b.message as string, note: b.note as string, locale: b.locale as string });
        await logAudit({ action: "giftcard_issue", role, detail: `…${lastFour(card.code)} ${card.amount} ${card.currency}` });
        const emailed = b.send === true && card.toEmail ? await sendGiftCardMail(card.id) : false;
        return NextResponse.json({ card: (await getGiftCardById(card.id)) ?? card, emailed }, { status: 201 });
      } catch (e) { return fail(e instanceof Error ? e.message : "Could not issue the gift card"); }
    }
    case "refund": {
      if (!owner) return ownerOnly();
      const r = await refundGiftCard(id, b.amount, { note: typeof b.note === "string" ? b.note : undefined });
      if (!r.ok) return fail(r.error);
      await logAudit({ action: "giftcard_refund", role, detail: `…${lastFour(r.card.code)} ${b.amount} ${r.card.currency}` });
      return NextResponse.json({ card: r.card });
    }
    case "void": {
      if (!owner) return ownerOnly();
      const r = await voidGiftCard(id, typeof b.note === "string" ? b.note : undefined);
      if (!r.ok) return fail(r.error);
      await logAudit({ action: "giftcard_void", role, detail: `…${lastFour(r.card.code)}` });
      return NextResponse.json({ card: r.card });
    }
    case "email": {
      if (!owner) return ownerOnly();
      const ok = await sendGiftCardMail(id, { force: true });
      return ok ? NextResponse.json({ ok: true, card: await getGiftCardById(id) }) : fail("The email was not sent (is an email provider set up, and does the card have an email?)");
    }
    default:
      return fail("Unknown action", 400);
  }
}
