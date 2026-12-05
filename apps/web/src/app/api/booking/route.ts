import { sendBookingMail, sendBookingSms } from "@/lib/booking-mail";
import { normalizePhone, smsReady } from "@/lib/sms";
import { getGiftCard, lastFour, normalizeGiftCode, refundGiftCard, spendable, spendDepositOnce, stripeMode, TEST_CARD_ERROR } from "@/lib/giftcards";
import { NextResponse } from "next/server";
import { bookingCalendar, bookingToken, getBooking, isValidBookingToken, bookingStaff, cancelBooking, confirmBookingGiftDeposit, createBooking, freeSlots, getBookingConfig } from "@/lib/booking-store";
import { depositCheckout, depositsAvailable } from "@/lib/booking-deposit";
import { sendNotification } from "@/lib/email";
import { clientIp, publicRateLimit } from "@/lib/rate-limit";
import { trustedSiteOrigin } from "@/lib/site-origin";
import { defaultLocale, isLocale } from "@/i18n/config";

export const dynamic = "force-dynamic";

/** Free slots for a date: GET /api/booking?date=YYYY-MM-DD&service=&staff= */
export async function GET(request: Request) {
  if (!await publicRateLimit(`bookingq:${clientIp(request)}`, 60, 60_000)) {
    return NextResponse.json({ slots: [] }, { status: 429 });
  }
  const q = new URL(request.url).searchParams;
  const date = q.get("date") ?? "";
  let service = q.get("service") || undefined;
  let staff = q.get("staff");
  const cfg = await getBookingConfig();
  // 3.8: moving an appointment offers the times of its own service and person.
  const moving = q.get("booking");
  if (moving && isValidBookingToken(moving, q.get("t"))) {
    const b = await getBooking(moving);
    if (b) { service = cfg.services?.find((s) => s.name === b.service)?.id; staff = b.staff ?? null; }
  }
  const deposits = await depositsAvailable();
  // 3.8: the day list for the picker, counted from the business's own date (not the visitor's or UTC).
  const calendar = q.get("calendar") === "1" ? bookingCalendar(cfg, 28) : undefined;
  return NextResponse.json({
    ...(calendar ?? {}),
    slots: await freeSlots(date, service, staff && staff !== "any" ? staff : undefined),
    services: (cfg.services ?? []).map(s => ({ id: s.id, name: s.name, duration: s.duration, price: s.price, ...(deposits && s.deposit ? { deposit: s.deposit } : {}) })),
    staff: await bookingStaff(service),
    depositCurrency: cfg.depositCurrency ?? "usd",
    timeZone: cfg.timeZone ?? "UTC",
    // 4.0: the form offers text messages when the owner turned them on and Twilio is connected.
    sms: !!cfg.sms && (await smsReady()),
    // 4.0: the form asks for a gift card code when the owner accepts them online.
    giftCards: cfg.giftCards === true,
  });
}

/** Book a slot (public — rate-limited + honeypot). A service with a deposit returns a Stripe checkout URL. */
export async function POST(request: Request) {
  if (!await publicRateLimit(`booking:${clientIp(request)}`, 5, 60_000)) {
    return NextResponse.json({ error: "Too many attempts — try again in a minute" }, { status: 429 });
  }
  const body = await request.json().catch(() => ({}));
  if (body._hp) return NextResponse.json({ ok: true });
  const origin = trustedSiteOrigin(request.url);
  const depositReady = !!origin && (await depositsAvailable());
  const locale = typeof body.locale === "string" && isLocale(body.locale) ? body.locale : defaultLocale;
  const phone = normalizePhone(body.phone);
  if (body.phone && !phone) return NextResponse.json({ error: "Enter your mobile number with the country code, for example +1 416 555 0123" }, { status: 422 });
  // 4.0: a gift card code (when accepted online). It must be valid and have something left; it pays the deposit
  // when it covers it, otherwise it is noted for the visit.
  let giftCard: { id: string; last4: string; balance: number; currency: string } | undefined;
  if (body.giftCode) {
    const cfg = await getBookingConfig();
    const card = cfg.giftCards ? await getGiftCard(normalizeGiftCode(body.giftCode)) : null;
    if (card?.test && card.status === "active" && (await stripeMode()) === "live") return NextResponse.json({ error: TEST_CARD_ERROR, code: "gift" }, { status: 422 });
    if (!card || !(await spendable(card))) return NextResponse.json({ error: "This gift card code is not valid or has nothing left", code: "gift" }, { status: 422 });
    giftCard = { id: card.id, last4: lastFour(card.code), balance: card.balance, currency: card.currency };
  }
  let result = await createBooking({ date: body.date, time: body.time, name: body.name, email: body.email, note: body.note, serviceId: body.serviceId, staffId: typeof body.staffId === "string" ? body.staffId : undefined, depositReady, locale, phone: phone || undefined, sms: body.sms === true && !!phone, giftCard });
  if ("error" in result) return NextResponse.json(result, { status: 422 });
  if (result.deposit?.giftCard) {
    // 4.1: the time is held ("pending") until the card is charged, once per booking; then it is confirmed. A request
    // that stops in between is settled by the scheduler from the card's history (confirmed if charged, else freed).
    const spent = await spendDepositOnce(result.deposit.giftCard, result.deposit.amount, result.id);
    if (!spent.ok) {
      await cancelBooking(result.id);
      return NextResponse.json({ error: spent.error === TEST_CARD_ERROR ? spent.error : "This gift card code is not valid or has nothing left", code: "gift" }, { status: 409 });
    }
    if (!(await confirmBookingGiftDeposit(result.id))) {
      await refundGiftCard(result.deposit.giftCard, result.deposit.amount, { note: "Deposit returned: the time was no longer held", bookingId: result.id });
      return NextResponse.json({ error: "That slot is not available" }, { status: 409 });
    }
    result = (await getBooking(result.id)) ?? result;
  }
  if (result.status === "pending") {
    const path = typeof body.path === "string" && /^\/[\w\-/]{0,200}$/.test(body.path) ? body.path : `/${locale}`;
    const url = await depositCheckout(result, new URL(path, origin!));
    if (!url) {
      await cancelBooking(result.id);
      return NextResponse.json({ error: "Couldn't start the deposit payment — try again" }, { status: 502 });
    }
    return NextResponse.json({ ok: true, checkout: url, booking: { slot: result.slot } }, { status: 201 });
  }
  const emailSent = await sendBookingMail(result,"confirmation");
  if (result.sms) await sendBookingSms(result, "confirmation").catch(() => false);
  const to = process.env.LEAD_NOTIFY_TO;
  if (to) await sendNotification(to, `New booking: ${result.slot}`, `${result.name} <${result.email}>\n${result.slot}${result.staffName ? ` · ${result.staffName}` : ""}\n${result.note ?? ""}`);
  return NextResponse.json({ ok: true, booking: { id: result.id, slot: result.slot, staff: result.staffName, token: bookingToken(result.id), ...(result.deposit?.giftCard ? { paidByGift: true } : result.giftCard ? { giftCard: true } : {}) }, emailSent }, { status: 201 });
}
