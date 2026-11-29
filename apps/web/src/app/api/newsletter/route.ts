import { readBoundedBody, RequestBodyTooLarge } from "@/lib/request-body";
import { NextResponse } from "next/server";
import { sendUserEmail } from "@/lib/user-email";
import { emailApiKey } from "@/lib/outbound";
import { releasePendingSubscription, subscribe } from "@/lib/newsletter-store";
import { clientIp, publicRateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/** Public newsletter signup. */
export async function POST(request: Request) {
  if (!await publicRateLimit(`nl:${clientIp(request)}`, 5, 60_000)) {
    return NextResponse.json({ error: "Too many attempts — try again in a minute" }, { status: 429 });
  }
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(new TextDecoder().decode(await readBoundedBody(request, 4096)));
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid request");
  } catch (error) {
    return NextResponse.json({ error: "Invalid newsletter request" }, { status: error instanceof RequestBodyTooLarge ? 413 : 400 });
  }
  if (body._hp) return NextResponse.json({ ok: true }); // honeypot
  const site = process.env.SITE_URL;
  if (!site || !emailApiKey()) return NextResponse.json({error:"Newsletter is not configured"},{status:503});
  let origin:URL; try { origin=new URL(site); } catch {return NextResponse.json({error:"Newsletter is not configured"},{status:503});}
  if (process.env.NODE_ENV === "production" && origin.protocol !== "https:") return NextResponse.json({error:"Newsletter is not configured"},{status:503});
  const result = await subscribe(typeof body.email === "string" ? body.email : "", typeof body.locale === "string" ? body.locale.slice(0, 5) : undefined);
  if ("error" in result) return NextResponse.json(result, { status: 422 });
  if (result.token) {
    const link = new URL("/api/newsletter/confirm",origin); link.searchParams.set("token",result.token);
    const sent = await sendUserEmail(result.email,"Confirm your newsletter subscription",`Confirm only if you requested this subscription: ${link.toString()}\nThis link expires in 24 hours.`);
    if (!sent) {
      await releasePendingSubscription(result.token);
      return NextResponse.json({ error: "Unable to send the confirmation email" }, { status: 502 });
    }
  }
  return NextResponse.json({ ok: true }, { status: 202 });
}
