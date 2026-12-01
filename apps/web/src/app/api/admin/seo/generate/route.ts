import { NextResponse } from "next/server";
import { getRole, hasAdminTab, getAdminUsername } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { getPages, savePage } from "@/lib/cms-store";
import { generateMeta } from "@/lib/seo";

/** AI-writes the SEO title + description for a page (needs ANTHROPIC_API_KEY). */
export async function POST(request: Request) {
  if (!(await hasAdminTab("seo"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const locale = body.locale === "fr" ? "fr" : "en";
  const page = (await getPages()).find((p) => p.id === body.pageId);
  if (!page) return NextResponse.json({ error: "Page not found" }, { status: 404 });

  const result = await generateMeta(page, locale);
  if ("error" in result) return NextResponse.json(result, { status: 501 });

  if (body.apply) {
    const { canPublish, gateSave } = await import("@/lib/publishing");
    const next = { ...page, title: { ...page.title, [locale]: result.title }, description: { ...page.description, [locale]: result.description } };
    await savePage((await canPublish()) ? next : gateSave(page, next, String(await getAdminUsername() ?? "member")));
    await logAudit({ action: "seo_ai_meta", role: await getRole(), detail: `${page.slug || "home"} (${locale})` });
  }
  return NextResponse.json(result);
}
