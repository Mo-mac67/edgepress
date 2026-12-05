import { NextResponse } from "next/server";
import { hasAdminTab } from "@/lib/admin-auth";
import { removeMedia, updateMedia } from "@/lib/cms-store";
import { purgeMedia } from "@/lib/forms-store";
import { resizedCacheUrls } from "@/lib/media-security";

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await hasAdminTab("media"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const item = await removeMedia(id);
  if (item) {
    await purgeMedia([item.key]);
    // 4.1: the resized copies cached here go at once; copies cached in other data centres are refused when asked
    // for (the media route checks that the original still exists).
    const cache = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;
    if (cache) await Promise.all(resizedCacheUrls(new URL(req.url).origin, item.key).map((u) => cache.delete(new Request(u)).catch(() => false)));
  }
  return NextResponse.json({ ok: !!item });
}

/** Edit title, alt text, folder and tags. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await hasAdminTab("media"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const body = await req.json().catch(() => null) as { title?: string; alt?: string; folder?: string; tags?: string[] } | null;
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const item = await updateMedia(id, body);
  return item ? NextResponse.json({ item }) : NextResponse.json({ error: "Not found" }, { status: 404 });
}
