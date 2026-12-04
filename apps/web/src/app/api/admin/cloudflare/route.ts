import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { requireReauth } from "@/lib/reauth";
import { logAudit } from "@/lib/audit-store";
import { cachedOverview, checkDomain, CloudflareError, connectDomain, domainBackups, forgetToken, rollbackDomain, saveToken, tokenStatus, workerName, type Purpose } from "@/lib/cloudflare-api";

export const dynamic = "force-dynamic";
const owner = async () => (await getRole()) === "super";
const fail = (e: unknown) => NextResponse.json({ error: e instanceof CloudflareError ? e.message : "Cloudflare request failed" }, { status: e instanceof CloudflareError ? 400 : 502 });

/** Owner-only: token status, domain backups and (with ?analytics=<days>) the Cloudflare overview. */
export async function GET(req: Request) {
  if (!(await owner())) return NextResponse.json({ error: "Owner only" }, { status: 403 });
  const url = new URL(req.url);
  const days = Math.min(90, Math.max(1, Number(url.searchParams.get("analytics")) || 0));
  try {
    const base = { worker: workerName(), tokens: await tokenStatus(), backups: await domainBackups(), siteUrl: process.env.SITE_URL ?? null };
    if (!url.searchParams.has("analytics")) return NextResponse.json(base);
    return NextResponse.json({ ...base, overview: await cachedOverview(url.host, days) });
  } catch (e) { return fail(e); }
}

export async function POST(req: Request) {
  if (!(await owner())) return NextResponse.json({ error: "Owner only" }, { status: 403 });
  const body = (await req.json().catch(() => null)) as { action?: string; purpose?: Purpose; token?: string; hostname?: string; replace?: boolean } | null;
  const purpose: Purpose = body?.purpose === "analytics" ? "analytics" : "domain";
  // Changing DNS (connect / restore) needs a fresh owner confirmation.
  if (body?.action === "domain-connect" || body?.action === "domain-rollback") { const denied = await requireReauth(req); if (denied) return denied; }
  try {
    switch (body?.action) {
      case "save-token": {
        const r = await saveToken(purpose, String(body.token ?? ""));
        await logAudit({ action: "cloudflare_token_saved", role: "super", detail: purpose });
        return NextResponse.json({ ok: true, ...r });
      }
      case "forget-token":
        await forgetToken(purpose);
        await logAudit({ action: "cloudflare_token_removed", role: "super", detail: purpose });
        return NextResponse.json({ ok: true });
      case "domain-check": return NextResponse.json(await checkDomain(String(body.hostname ?? "")));
      case "domain-connect": {
        const r = await connectDomain(String(body.hostname ?? ""), body.replace === true);
        await logAudit({ action: "domain_connected", role: "super", detail: r.hostname });
        return NextResponse.json({ ok: true, ...r });
      }
      case "domain-rollback": {
        const r = await rollbackDomain(String(body.hostname ?? ""));
        await logAudit({ action: "domain_rolled_back", role: "super", detail: r.hostname });
        return NextResponse.json({ ok: true, ...r });
      }
      default: return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    }
  } catch (e) { return fail(e); }
}
