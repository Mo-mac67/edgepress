import { NextResponse } from "next/server";
import { appendEvent, EVENT_TYPES, type EventType } from "@/lib/events-store";
import { clientIp, publicRateLimit } from "@/lib/rate-limit";

export async function POST(request: Request) {
  if (process.env.EDGEPRESS_STORAGE === "kv" && process.env.EDGEPRESS_KV_ANALYTICS !== "1") return NextResponse.json({ ok: false, disabled: true }, { status: 503 });
  if (!await publicRateLimit(`track:${clientIp(request)}`, 120, 60_000)) {
    return NextResponse.json({ ok: false }, { status: 429 });
  }
  const body = await request.json().catch(() => null);
  if (!body || !EVENT_TYPES.includes(body.type)) {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  await appendEvent({
    type: body.type as EventType,
    path: String(body.path ?? "/"),
    locale: String(body.locale ?? "en"),
    sessionId: String(body.sessionId ?? "anon"),
    meta: undefined,
  });
  return NextResponse.json({ ok: true });
}
