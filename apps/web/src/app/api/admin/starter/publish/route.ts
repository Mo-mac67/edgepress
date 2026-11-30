import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { deletePage, getPages, saveNav, savePage, saveTheme } from "@/lib/cms-store";
import { deleteJsonDoc, readJsonDoc } from "@/lib/storage";
import { STARTER_PENDING } from "@/lib/starter-templates";
import type { NavItem, ThemeSettings } from "@/lib/cms-types";

type Pending = { intended: Record<string, string>; nav?: NavItem[]; theme?: ThemeSettings };

/** GET: is a starter design waiting? POST: publish it (live pages at the same addresses go to the Trash, restorable).
 *  DELETE: discard it (its draft pages go to the Trash). */
export async function GET() {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Owner only" }, { status: 403 });
  const p = await readJsonDoc<Pending | null>(STARTER_PENDING, null);
  return NextResponse.json({ pending: !!p, pages: p ? Object.keys(p.intended).length : 0 });
}

export async function POST() {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Owner only" }, { status: 403 });
  const p = await readJsonDoc<Pending | null>(STARTER_PENDING, null);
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
  await deleteJsonDoc(STARTER_PENDING);
  await logAudit({ action: "starter_published", role: "super", detail: `${published} pages published, ${replaced} moved to Trash` });
  return NextResponse.json({ ok: true, published, replaced });
}

export async function DELETE() {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Owner only" }, { status: 403 });
  const p = await readJsonDoc<Pending | null>(STARTER_PENDING, null);
  if (p) for (const id of Object.keys(p.intended)) await deletePage(id);
  await deleteJsonDoc(STARTER_PENDING);
  return NextResponse.json({ ok: true });
}
