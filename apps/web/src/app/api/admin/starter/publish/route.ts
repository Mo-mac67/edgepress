import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { deletePage, getPages, saveNav, savePage, saveTheme } from "@/lib/cms-store";
import { deleteJsonDoc, readJsonDoc } from "@/lib/storage";
import { discardTemplate, pendingTemplate, publishTemplate } from "@/lib/site-template-install";
import type { NavItem, ThemeSettings } from "@/lib/cms-types";

/** A starter applied by 3.x and never published (before the 4.0 template library). */
const LEGACY_PENDING = "starter-pending.json";
type Legacy = { intended: Record<string, string>; nav?: NavItem[]; theme?: ThemeSettings };

/**
 * Kept for older clients. GET: is a template waiting? POST: publish it. DELETE: discard it.
 * The 4.0 template library does the same with /api/admin/site-templates.
 */
export async function GET() {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Owner only" }, { status: 403 });
  const [p, legacy] = await Promise.all([pendingTemplate(), readJsonDoc<Legacy | null>(LEGACY_PENDING, null)]);
  return NextResponse.json({ pending: !!(p || legacy), pages: p ? p.pages.length : legacy ? Object.keys(legacy.intended).length : 0 });
}

export async function POST() {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Owner only" }, { status: 403 });
  const r = await publishTemplate();
  if (r) {
    await logAudit({ action: "template_publish", role: "super", detail: `${r.published} pages${r.design ? " + design" : ""}` });
    return NextResponse.json({ ok: true, published: r.published, replaced: 0 });
  }
  const p = await readJsonDoc<Legacy | null>(LEGACY_PENDING, null);
  if (!p) return NextResponse.json({ error: "No design is waiting to be published." }, { status: 404 });
  const pages = await getPages();
  let replaced = 0, published = 0;
  for (const [id, slug] of Object.entries(p.intended)) {
    const draft = pages.find((x) => x.id === id && !x.trashed);
    if (!draft) continue;
    for (const old of pages.filter((x) => x.slug === slug && x.id !== id && !x.trashed)) { await deletePage(old.id); replaced++; }
    await savePage({ ...draft, slug, status: "published" });
    published++;
  }
  if (p.theme) await saveTheme(p.theme);
  if (Array.isArray(p.nav)) await saveNav(p.nav);
  await deleteJsonDoc(LEGACY_PENDING);
  await logAudit({ action: "starter_published", role: "super", detail: `${published} pages published, ${replaced} moved to Trash` });
  return NextResponse.json({ ok: true, published, replaced });
}

export async function DELETE() {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Owner only" }, { status: 403 });
  if (await discardTemplate()) return NextResponse.json({ ok: true });
  const p = await readJsonDoc<Legacy | null>(LEGACY_PENDING, null);
  if (p) for (const id of Object.keys(p.intended)) await deletePage(id);
  await deleteJsonDoc(LEGACY_PENDING);
  return NextResponse.json({ ok: true });
}
