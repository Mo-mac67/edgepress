import { NextResponse } from "next/server";
import { getAdminUsername, getRole } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { deleteCodeSnippet, isTrusted, updateCodeSnippet } from "@/lib/code-snippets";

type Ctx = { params: Promise<{ id: string }> };

/** Owner only: change a snippet (any of its fields; saving signs the code again) or delete it. */
export async function PATCH(request: Request, { params }: Ctx) {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const result = await updateCodeSnippet(id, body ?? {}, String((await getAdminUsername()) ?? "super"));
  if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status ?? 422 });
  const what = typeof body?.enabled === "boolean" && Object.keys(body).length === 1 ? (body.enabled ? "turned on" : "turned off") : "saved";
  await logAudit({ action: "code_snippet_update", role: "super", detail: `${result.name}: ${what}` });
  return NextResponse.json({ snippet: { ...result, sig: undefined, trusted: isTrusted(result) } });
}

export async function DELETE(_request: Request, { params }: Ctx) {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const gone = await deleteCodeSnippet(id);
  if (!gone) return NextResponse.json({ error: "Snippet not found" }, { status: 404 });
  await logAudit({ action: "code_snippet_delete", role: "super", detail: gone.name });
  return NextResponse.json({ ok: true });
}
