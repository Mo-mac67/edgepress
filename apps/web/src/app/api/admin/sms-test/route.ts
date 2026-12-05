import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { getSettings } from "@/lib/cms-store";
import { sendSms } from "@/lib/sms";

export const dynamic = "force-dynamic";

/** 4.0: one test message to a number the owner types (owner only; Twilio charges for it). */
export async function POST(req: Request) {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Owner only" }, { status: 403 });
  const { to } = (await req.json().catch(() => ({}))) as { to?: string };
  const site = (await getSettings().catch(() => null))?.brandName || "EdgePress";
  const r = await sendSms(String(to ?? ""), `${site}: test message from your website. Appointment texts will look like this.`);
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: 422 });
}
