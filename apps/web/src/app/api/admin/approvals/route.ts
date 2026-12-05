import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { awaitingApproval } from "@/lib/publishing";
import { previewToken } from "@/lib/preview";

/** Owner's approval queue: pages and posts waiting, each page with a private preview path. */
export async function GET() {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Owner only" }, { status: 403 });
  const { pages, posts } = await awaitingApproval();
  return NextResponse.json({
    pages: pages.map((p) => ({ id: p.id, slug: p.slug, title: p.title, live: p.status === "published", changes: !!p.staged, by: p.review?.by, at: p.review?.at, preview: `/${p.slug}?preview=${previewToken(p.id, 2)}${p.staged ? "&staged=1" : ""}` })),
    posts: posts.map((p) => ({ id: p.id, slug: p.slug, title: p.title, live: p.status === "published", changes: !!p.staged, by: p.review?.by, at: p.review?.at, preview: `/blog/${p.slug}${p.staged ? "?staged=1" : ""}` })),
  });
}
