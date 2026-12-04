import { NextResponse } from "next/server";
import { hasAdminTab } from "@/lib/admin-auth";
import { getPages } from "@/lib/cms-store";
import { previewExpiry, previewToken } from "@/lib/preview";

/** A private, expiring link that shows this page's draft (or its changes awaiting approval) without signing in. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await hasAdminTab("pages"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const page = (await getPages()).find((p) => p.id === id);
  if (!page) return NextResponse.json({ error: "Page not found" }, { status: 404 });
  const days = Number(new URL(request.url).searchParams.get("days")) || 7;
  const token = previewToken(page.id, days);
  const staged = page.staged ? "&staged=1" : "";
  return NextResponse.json({ token, path: `/${page.slug}?preview=${token}${staged}`, expiresAt: previewExpiry(token)?.toISOString() });
}
