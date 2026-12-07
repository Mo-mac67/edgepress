import { NextResponse } from "next/server";
import { getAdminUsername, getRole } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { getPages } from "@/lib/cms-store";
import { createCodeSnippet, getCodeSnippets, isTrusted, migrateAppearanceCode, MAX_CODE, MAX_SNIPPETS } from "@/lib/code-snippets";

/**
 * 4.0 code snippets (owner only). GET lists them (moving Appearance's old custom code into a snippet first), with
 * whether each one runs as written, and the pages a snippet can be limited to. POST creates one.
 */
export async function GET() {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const migrated = await migrateAppearanceCode();
  if (migrated) await logAudit({ action: "custom_code_migrate", role: "super", detail: "Appearance custom code moved to Code snippets" });
  const [list, pages] = await Promise.all([getCodeSnippets(), getPages()]);
  return NextResponse.json({
    snippets: list.map((s) => ({ ...s, sig: undefined, trusted: isTrusted(s) })),
    pages: pages.filter((p) => !p.trashed).map((p) => ({ id: p.id, slug: p.slug, title: p.title })),
    limits: { snippets: MAX_SNIPPETS, code: MAX_CODE },
    migrated,
  });
}

export async function POST(request: Request) {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const result = await createCodeSnippet(body ?? {}, String((await getAdminUsername()) ?? "super"));
  if ("error" in result) return NextResponse.json(result, { status: 422 });
  await logAudit({ action: "code_snippet_create", role: "super", detail: `${result.name}${result.enabled ? " (on)" : ""}` });
  return NextResponse.json({ snippet: { ...result, sig: undefined, trusted: isTrusted(result) } }, { status: 201 });
}
