import { sendBookingMail } from "@/lib/booking-mail";
import { NextResponse } from "next/server";
import { bookingStaff, cancelBooking, createBooking, freeSlots, getBookingConfig } from "@/lib/booking-store";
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
  const service = q.get("service") || undefined;
  const staff = q.get("staff");
  const cfg = await getBookingConfig();
  const deposits = await depositsAvailable();
  return NextResponse.json({
    slots: await freeSlots(date, service, staff && staff !== "any" ? staff : undefined),
    services: (cfg.services ?? []).map(s => ({ id: s.id, name: s.name, duration: s.duration, price: s.price, ...(deposits && s.deposit ? { deposit: s.deposit } : {}) })),
    staff: await bookingStaff(service),
    depositCurrency: cfg.depositCurrency ?? "usd",
    timeZone: cfg.timeZone ?? "UTC",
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
  const result = await createBooking({ date: body.date, time: body.time, name: body.name, email: body.email, note: body.note, serviceId: body.serviceId, staffId: typeof body.staffId === "string" ? body.staffId : undefined, depositReady });
  if ("error" in result) return NextResponse.json(result, { status: 422 });
  if (result.status === "pending") {
    const locale = typeof body.locale === "string" && isLocale(body.locale) ? body.locale : defaultLocale;
    const path = typeof body.path === "string" && /^\/[\w\-/]{0,200}$/.test(body.path) ? body.path : `/${locale}`;
    const url = await depositCheckout(result, new URL(path, origin!));
    if (!url) {
      await cancelBooking(result.id);
      return NextResponse.json({ error: "Couldn't start the deposit payment — try again" }, { status: 502 });
    }
    return NextResponse.json({ ok: true, checkout: url, booking: { slot: result.slot } }, { status: 201 });
  }
  const emailSent = await sendBookingMail(result,"confirmation");
  const to = process.env.LEAD_NOTIFY_TO;
  if (to) await sendNotification(to, `New booking: ${result.slot}`, `${result.name} <${result.email}>\n${result.slot}${result.staffName ? ` · ${result.staffName}` : ""}\n${result.note ?? ""}`);
  return NextResponse.json({ ok: true, booking: { slot: result.slot, staff: result.staffName }, emailSent }, { status: 201 });
}
