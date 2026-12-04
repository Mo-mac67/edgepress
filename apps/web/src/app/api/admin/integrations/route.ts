import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { getIntegrations, publicIntegrations, saveIntegrations } from "@/lib/integrations";

export const dynamic = "force-dynamic";

/** 4.0 Google Business and Twilio (owner only). Keys and tokens go in, never out. */
export async function GET() {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Owner only" }, { status: 403 });
  return NextResponse.json(publicIntegrations(await getIntegrations()));
}

export async function POST(req: Request) {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Owner only" }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as Parameters<typeof saveIntegrations>[0];
  try {
    const next = await saveIntegrations(body);
    await logAudit({ action: "integrations", role: "super", detail: [body.google ? "google" : "", body.twilio === null ? "twilio removed" : body.twilio ? "twilio" : ""].filter(Boolean).join(", ") });
    return NextResponse.json(publicIntegrations(next));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Could not save" }, { status: 422 });
  }
}
