import { NextResponse } from "next/server";
import { getRole, hasAdminTab } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { deleteEntry, getEntry, updateEntry } from "@/lib/content-store";
import { dispatchWebhook } from "@/lib/webhooks";

export async function PATCH(request: Request, { params }: { params: Promise<{ slug: string; id: string }> }) {
  if (!(await hasAdminTab("collections"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { slug, id } = await params;
  const before = await getEntry(slug, id);
  const body = await request.json().catch(() => ({}));
  const entry = await updateEntry(slug, id, { slug: body.slug, status: body.status, data: body.data });
  if (!entry) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const effects = await Promise.allSettled([
    getRole().then(role => logAudit({ action: "entry_update", role, detail: `${slug}/${entry.slug}` })),
    dispatchWebhook("entry.updated", entry),
    ...(entry.status === "published" && before?.status !== "published" ? [dispatchWebhook("entry.published", entry)] : []),
  ]);
  if (effects.some(effect => effect.status === "rejected")) console.error("[entries] notification or audit failed after updating entry");
  return NextResponse.json({ entry });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ slug: string; id: string }> }) {
  if (!(await hasAdminTab("collections"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { slug, id } = await params;
  const ok = await deleteEntry(slug, id);
  if (ok) {
    const effects = await Promise.allSettled([
      getRole().then(role => logAudit({ action: "entry_delete", role, detail: `${slug}/${id}` })),
      dispatchWebhook("entry.deleted", { type: slug, id }),
    ]);
    if (effects.some(effect => effect.status === "rejected")) console.error("[entries] notification or audit failed after deleting entry");
  }
  return NextResponse.json({ ok });
}
