import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { aiReady } from "@/lib/ai/engine";
import { importSiteBatch } from "@/lib/site-import";
import { OutboundNotApproved, approvedFrom } from "@/lib/safe-fetch";

/** Whole-site import: one batch per call (the client loops until done: true).
 *  Reads the target site's sitemap.xml and rebuilds each page as a draft. */
export async function POST(request: Request) {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!(await aiReady())) return NextResponse.json({ error: "AI isn't available yet. On Cloudflare, activate Workers AI once in your dashboard (Workers & Pages → AI) — it's free — then redeploy. Or add your own AI key in the AI tab. Site import needs AI to rebuild each page." }, { status: 400 });
  const body = await request.json().catch(() => ({}));
  const url = String(body.url ?? "").trim();
  const locale = String(body.locale ?? "en");
  if (!/^https?:\/\//.test(url)) return NextResponse.json({ error: "Enter the site's URL (e.g. https://example.com)" }, { status: 422 });

  try {
    // 3.8.4: like a single page, the site's address is read only once the owner approves it for this import.
    const progress = await importSiteBatch(url, locale, approvedFrom(body));
    if (progress.imported > 0) {
      await logAudit({ action: "ai_import_site", role: await getRole(), detail: `${new URL(url).origin}: +${progress.imported} (${progress.remaining} left)` });
    }
    return NextResponse.json(progress);
  } catch (e) {
    if (e instanceof OutboundNotApproved) return NextResponse.json({ error: e.message, needsApproval: e.host }, { status: 403 });
    const msg = e instanceof Error ? e.message : "Import failed";
    const status = /sitemap fetch failed/.test(msg) ? 422 : 502;
    return NextResponse.json({ error: /sitemap/.test(msg) ? "Couldn't read that site's sitemap.xml — check the URL." : msg }, { status });
  }
}
