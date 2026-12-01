import { NextResponse } from "next/server";
import { hasAdminTab } from "@/lib/admin-auth";
import { deleteSubmission, getForm, getSubmissions, pageSubmissions, submissionsToCsv } from "@/lib/forms-store";

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  if (!(await hasAdminTab("forms"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { slug } = await params;
  const form = await getForm(slug);
  if (!form) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const url = new URL(request.url);
  if (url.searchParams.has("cursor")) {
    const status = url.searchParams.get("status");
    const page = await pageSubmissions(slug, { limit: Number(url.searchParams.get("limit")) || 50, cursor: url.searchParams.get("cursor") || undefined, status: status === "spam" || status === "ok" ? status : undefined });
    return NextResponse.json({ submissions: page.submissions, next: page.next ?? null, fields: form.fields });
  }
  const subs = await getSubmissions(slug);

  if (url.searchParams.get("format") === "csv") {
    return new NextResponse(submissionsToCsv(form, subs), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${slug}-submissions.csv"`,
      },
    });
  }
  return NextResponse.json({ submissions: subs, fields: form.fields });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  if (!(await hasAdminTab("forms"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { slug } = await params;
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id required" }, { status: 422 });
  return NextResponse.json({ ok: await deleteSubmission(slug, id) });
}
