import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { SITE_TEMPLATES, siteTemplate } from "@/lib/site-templates";
import { installTemplate } from "@/lib/site-template-install";

export const dynamic = "force-dynamic";

/**
 * Kept for older clients: the 3.x starter sites are now the built-in template library (/api/admin/site-templates).
 * The three old names install their closest template.
 */
const LEGACY: Record<string, string> = { studio: "counsel", atelier: "portfolio", local: "bistro" };

export async function GET() {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Owner only" }, { status: 403 });
  return NextResponse.json({ starters: SITE_TEMPLATES.map(({ id, name, description, theme }) => ({ id, name, description, accent: theme.colors.accent })) });
}

export async function POST(req: Request) {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Owner only" }, { status: 403 });
  const body = (await req.json().catch(() => null)) as { id?: string; brandName?: string } | null;
  const t = siteTemplate(LEGACY[String(body?.id)] ?? String(body?.id ?? ""));
  if (!t) return NextResponse.json({ error: "Unknown template" }, { status: 400 });
  try {
    const r = await installTemplate(t.id, { brandName: body?.brandName, by: "super" });
    await logAudit({ action: "template_install", role: "super", detail: `${t.name}: ${r.pages} pages (drafts)` });
    return NextResponse.json({ ok: true, pages: r.pages, images: 0 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Could not apply the template" }, { status: 422 });
  }
}
