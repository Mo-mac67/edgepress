import { NextResponse } from "next/server";
import { addReview } from "@/lib/reviews-store";
import { clientIp, publicRateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/** 4.0: a customer's review of a completed visit (private link from the thank-you email). Never public until approved. */
export async function POST(req: Request) {
  if (!(await publicRateLimit(`review:${clientIp(req)}`, 5, 60_000))) return NextResponse.json({ error: "Too many attempts. Try again in a minute." }, { status: 429 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.bookingId !== "string") return NextResponse.json({ error: "Bad request" }, { status: 400 });
  if (body._hp) return NextResponse.json({ ok: true }, { status: 201 }); // honeypot
  const r = await addReview({ bookingId: body.bookingId, token: body.t, name: body.name, rating: body.rating, text: body.text, consent: body.consent, locale: typeof body.locale === "string" ? body.locale : undefined });
  if ("error" in r) return NextResponse.json({ error: r.error }, { status: r.status ?? 422 });
  return NextResponse.json({ ok: true }, { status: 201 });
}
