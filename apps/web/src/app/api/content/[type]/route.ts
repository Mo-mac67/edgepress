import { NextResponse } from "next/server";
import { expandRelations, getContentType, getEntries, getPublishedEntries } from "@/lib/content-store";
import { tokenFromRequest, verifyApiKey } from "@/lib/api-keys";

export const dynamic = "force-dynamic";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Authorization, Content-Type" };

export function OPTIONS() {
  return new NextResponse(null, { headers: cors });
}

/**
 * Public Content API. Returns published entries of a content type as JSON.
 * `?status=all` (drafts included) requires a valid API key (scoped Bearer token).
 * The type's field schema is included so consumers can render generically.
 */
export async function GET(request: Request, { params }: { params: Promise<{ type: string }> }) {
  const { type: typeSlug } = await params;
  const type = await getContentType(typeSlug);
  if (!type) return NextResponse.json({ error: "Unknown content type" }, { status: 404, headers: cors });

  const url = new URL(request.url);
  const wantAll = url.searchParams.get("status") === "all";
  if (wantAll && !(await verifyApiKey(tokenFromRequest(request), `draft:${typeSlug}`))) {
    return NextResponse.json({ error: "API key required for drafts" }, { status: 401, headers: cors });
  }

  let all = wantAll ? await getEntries(typeSlug) : await getPublishedEntries(typeSlug);
  const slugFilter=url.searchParams.get("slug");
  if(slugFilter) all=all.filter(e=>e.slug===slugFilter);
  const sort=url.searchParams.get("sort");
  if(sort==="createdAt"||sort==="-createdAt"||sort==="updatedAt"||sort==="-updatedAt"){
    const field=sort.endsWith("createdAt")?"createdAt":"updatedAt";
    const direction=sort.startsWith("-")?-1:1;
    all=[...all].sort((a,b)=>direction*String(a[field]).localeCompare(String(b[field]))||a.id.localeCompare(b.id));
  }
  const limit = Math.max(1, Math.min(Math.trunc(Number(url.searchParams.get("limit")) || 100),500));
  const offset = Math.max(0,Math.min(Math.trunc(Number(url.searchParams.get("offset"))||0),100000));
  let sliced = all.slice(offset, offset + limit);
  // ?expand=1 embeds published entries referenced by relation fields.
  if (url.searchParams.get("expand") === "1") sliced = await expandRelations(type, sliced);
  // Spread data first so system fields stay authoritative even if a content
  // type defines a field named "status"/"id"/etc.
  const entries = sliced.map(({ id, slug, status, data, createdAt, updatedAt }) => ({ ...data, id, slug, status, createdAt, updatedAt }));

  return NextResponse.json(
    { type: { slug: type.slug, name: type.name, fields: type.fields }, count: entries.length, total: all.length, nextOffset: offset+entries.length<all.length?offset+entries.length:null, entries },
    { headers: { ...cors, ...(wantAll ? {"Cache-Control":"private, no-store"} : {}) } },
  );
}
