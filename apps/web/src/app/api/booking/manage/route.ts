import { NextResponse } from "next/server";
import { cancelByCustomer, getBooking, isValidBookingToken, rescheduleByCustomer } from "@/lib/booking-store";
import { sendBookingMail } from "@/lib/booking-mail";
import { sendNotification } from "@/lib/email";
import { clientIp, publicRateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/** 3.8: a customer's own appointment, through the private link in their email (no account). */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const id = q.get("id") ?? "", t = q.get("t");
  if (!await publicRateLimit(`bookingm:${clientIp(request)}`, 60, 60_000)) return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  if (!isValidBookingToken(id, t)) return NextResponse.json({ error: "This link is not valid" }, { status: 404 });
  const b = await getBooking(id);
  if (!b) return NextResponse.json({ error: "This link is not valid" }, { status: 404 });
  return NextResponse.json({ booking: { slot: b.slot, status: b.status, service: b.service, staff: b.staffName, timeZone: b.timeZone, name: b.name, deposit: !!b.deposit } });
}

export async function POST(request: Request) {
  if (!await publicRateLimit(`bookingm:${clientIp(request)}`, 10, 60_000)) return NextResponse.json({ error: "Too many attempts — try again in a minute" }, { status: 429 });
  const body = await request.json().catch(() => ({}));
  const id = String(body.id ?? "");
  if (body.action === "cancel") {
    const r = await cancelByCustomer(id, body.t);
    if ("error" in r) return NextResponse.json(r, { status: 422 });
    await sendBookingMail(r.booking, "cancelled").catch(() => false);
    const to = process.env.LEAD_NOTIFY_TO;
    if (to) await sendNotification(to, `Booking cancelled by the customer: ${r.booking.slot}`, `${r.booking.name} <${r.booking.email}>`).catch(() => false);
    return NextResponse.json({ ok: true });
  }
  if (body.action === "reschedule") {
    const r = await rescheduleByCustomer(id, body.t, String(body.date ?? ""), String(body.time ?? ""));
    if ("error" in r) return NextResponse.json(r, { status: 422 });
    await sendBookingMail(r.booking, "confirmation").catch(() => false);
    const to = process.env.LEAD_NOTIFY_TO;
    if (to) await sendNotification(to, `Booking moved by the customer: ${r.booking.slot}`, `${r.booking.name} <${r.booking.email}>`).catch(() => false);
    const { bookingToken } = await import("@/lib/booking-store");
    return NextResponse.json({ ok: true, booking: { id: r.booking.id, slot: r.booking.slot, token: bookingToken(r.booking.id) } });
  }
  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
