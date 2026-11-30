import { NextResponse } from "next/server";
import { hasAdminTab } from "@/lib/admin-auth";
import { removeMedia, updateMedia } from "@/lib/cms-store";
import { purgeMedia } from "@/lib/forms-store";

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await hasAdminTab("media"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const item = await removeMedia(id);
  if (item) await purgeMedia([item.key]);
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
