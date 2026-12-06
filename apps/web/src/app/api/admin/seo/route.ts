import { NextResponse } from "next/server";
import { getRole, hasAdminTab } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { getSeo, saveSeo } from "@/lib/cms-store";
import { aiReady } from "@/lib/ai/engine";
import { DEFAULT_SEO, type SeoSettings } from "@/lib/cms-types";

export async function GET() {
  if (!(await hasAdminTab("seo"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({
    seo: await getSeo(),
    aiAvailable: await aiReady(),
    siteUrl: process.env.SITE_URL ?? "",
    canManageVerification: (await getRole()) === "super",
  });
}

export async function POST(request: Request) {
  if (!(await hasAdminTab("seo"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { seo?: Partial<SeoSettings> } | null;
  const seo = body?.seo;
  if (!seo || typeof seo !== "object" || Array.isArray(seo)) return NextResponse.json({ error: "Invalid" }, { status: 400 });
  const current = await getSeo();
  const role = await getRole();
  const ownerFields = ["ga4Id", "gtmId", "fbPixelId", "googleVerification", "bingVerification"] as const;
  if (role !== "super" && ownerFields.some((field) => Object.hasOwn(seo, field) && seo[field] !== current[field])) {
    return NextResponse.json({ error: "Only the owner can change tracking or site verification settings" }, { status: 403 });
  }
  const merged: SeoSettings = {
    ...DEFAULT_SEO,
    ...current,
    ...seo,
    business: { ...DEFAULT_SEO.business, ...current.business, ...seo.business },
    indexNowKey: current.indexNowKey, // key is system-managed
  };
  await saveSeo(merged);
  await logAudit({ action: "seo_save", role });
  return NextResponse.json({ ok: true });
}
