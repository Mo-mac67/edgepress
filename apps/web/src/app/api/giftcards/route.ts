import { NextResponse } from "next/server";
import { giftCardBalance, giftCardForSession } from "@/lib/giftcards";
import { clientIp, publicRateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/** 4.0: after paying, the gift card block asks for the new card: GET ?session=cs_… (the buyer's own session). */
export async function GET(req: Request) {
  if (!(await publicRateLimit(`giftq:${clientIp(req)}`, 40, 60_000))) return NextResponse.json({ ready: false }, { status: 429 });
  const session = new URL(req.url).searchParams.get("session") ?? "";
  const card = await giftCardForSession(session);
  if (!card) return NextResponse.json({ ready: false }, { headers: { "Cache-Control": "no-store" } });
  return NextResponse.json({ ready: true, code: card.code, amount: card.amount, currency: card.currency, emailedTo: card.emailedTo ?? card.toEmail ?? card.buyerEmail ?? null, test: !!card.test }, { headers: { "Cache-Control": "no-store" } });
}

/** 4.0: what is left on a card: POST { code }. Rate limited; says nothing about who bought it. */
export async function POST(req: Request) {
  if (!(await publicRateLimit(`giftb:${clientIp(req)}`, 10, 60_000))) return NextResponse.json({ error: "Too many attempts. Try again in a minute." }, { status: 429 });
  const body = (await req.json().catch(() => ({}))) as { code?: unknown };
  const r = await giftCardBalance(body.code);
  return r ? NextResponse.json(r) : NextResponse.json({ error: "invalid" }, { status: 404 });
}
