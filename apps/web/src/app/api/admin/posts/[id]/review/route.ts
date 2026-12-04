import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { approvePost, rejectPost } from "@/lib/publishing";
import { pingIndexNow } from "@/lib/seo";

/** Owner decisions on a post: { action: "approve" | "reject", note? }. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Only the owner can approve" }, { status: 403 });
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as { action?: string; note?: string };
  const post = body.action === "approve" ? await approvePost(id) : body.action === "reject" ? await rejectPost(id, typeof body.note === "string" ? body.note : undefined) : undefined;
  if (post === undefined) return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  if (!post) return NextResponse.json({ error: "Post not found" }, { status: 404 });
  if (post.status === "published") await pingIndexNow(`blog/${post.slug}`).catch(() => {});
  return NextResponse.json({ post });
}
