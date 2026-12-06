import { NextResponse } from "next/server";
import { getRole, hasAdminTab } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { getSubscribers, recordCampaign, unsubscribeToken } from "@/lib/newsletter-store";
import { emailApiKey, resendFetch } from "@/lib/outbound";

/**
 * Sends a campaign to every subscriber via Resend's batch endpoint (chunks of
 * 100). Each email carries a signed unsubscribe link. Without RESEND_API_KEY
 * the campaign is logged, not sent — same key-free behaviour as all email.
 * Owner only: mass email is not a team-member action.
 */
export async function POST(request: Request) {
  if (!(await hasAdminTab("newsletter"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Owner only" }, { status: 403 });
  const body = await request.json().catch(() => ({}));
  const subject = String(body.subject ?? "").trim().slice(0, 150);
  const text = String(body.body ?? "").trim().slice(0, 50_000);
  if (!subject || !text) return NextResponse.json({ error: "Subject and body are required" }, { status: 422 });

  const subs = await getSubscribers();
  if (subs.length === 0) return NextResponse.json({ error: "No subscribers yet" }, { status: 422 });

  const apiKey = emailApiKey();
  const from = process.env.LEAD_NOTIFY_FROM ?? "newsletter@example.com";
  const site = process.env.SITE_URL ?? "";
  if (apiKey && (!site.startsWith("https://") || !process.env.NEWSLETTER_SENDER_ADDRESS)) return NextResponse.json({error:"Configure HTTPS SITE_URL and NEWSLETTER_SENDER_ADDRESS"},{status:503});
  if (subs.length > 2000) return NextResponse.json({error:"Campaign exceeds 2000 recipient limit"},{status:422});
  let delivered = false;

  if (apiKey) {
    // Workers subrequest budget: 100 emails per batch call, max 20 calls here.
    const CHUNK = 100;
    const MAX_CHUNKS = 20;
    const chunks: typeof subs[] = [];
    for (let i = 0; i < subs.length && chunks.length < MAX_CHUNKS; i += CHUNK) chunks.push(subs.slice(i, i + CHUNK));
    for (const chunk of chunks) {
      const payload = chunk.map((s) => {
        const link = new URL("/api/newsletter/unsubscribe", site);
        link.searchParams.set("id", s.id);
        link.searchParams.set("token", unsubscribeToken(s.email));
        return {
        from,
        to: s.email,
        subject,
        text: `${text}\n\n${process.env.NEWSLETTER_SENDER_ADDRESS ?? ""}\nUnsubscribe: ${link}`,
        headers: { "List-Unsubscribe": `<${link}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
        };
      });
      const res = await resendFetch("https://api.resend.com/emails/batch", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal:AbortSignal.timeout(15000),
      });
      if (!res.ok) return NextResponse.json({ error: `Send failed (${res.status}) — campaign aborted` }, { status: 502 });
    }
    delivered = true;
  } else {
    console.info(`[newsletter] (not sent — no RESEND_API_KEY)\nSubject: ${subject}\nRecipients: ${subs.length}\n${text.slice(0, 500)}`);
  }

  const campaign = await recordCampaign({ subject, recipients: subs.length, delivered });
  await logAudit({ action: "newsletter_send", role: "super", detail: `${subject} → ${subs.length}` });
  return NextResponse.json({ ok: true, campaign });
}
