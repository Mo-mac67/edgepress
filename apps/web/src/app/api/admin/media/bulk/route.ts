import { NextResponse } from "next/server";
import { hasAdminTab } from "@/lib/admin-auth";
import { bulkUpdateMedia, cleanTags, removeMediaMany } from "@/lib/cms-store";
import { purgeMedia } from "@/lib/forms-store";

/** Bulk actions on the media library: move to a folder, add tags, or delete. */
export async function POST(req: Request) {
  if (!(await hasAdminTab("media"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => null) as { ids?: unknown; action?: string; folder?: string; tags?: unknown } | null;
  const ids = Array.isArray(body?.ids) ? body!.ids.filter((x): x is string => typeof x === "string").slice(0, 500) : [];
  if (!ids.length) return NextResponse.json({ error: "Nothing selected" }, { status: 400 });
  if (body?.action === "move") return NextResponse.json({ updated: await bulkUpdateMedia(ids, { folder: body.folder ?? "" }) });
  if (body?.action === "tag") return NextResponse.json({ updated: await bulkUpdateMedia(ids, { addTags: cleanTags(body.tags) }) });
  if (body?.action === "delete") {
    // Files go through the durable deletion queue: a storage error keeps the key queued and the next purge
    // (any later delete, or the nightly job) finishes it, so no orphaned file is ever forgotten.
    const removed = await removeMediaMany(ids);
    const { queued } = await purgeMedia(removed.map((i) => i.key));
    return NextResponse.json({ deleted: removed.length, pending: queued });
  }
  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
