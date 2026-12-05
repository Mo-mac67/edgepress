import { NextResponse } from "next/server";
import { expandRelations, getContentType, getEntries, getPublishedEntries, pageEntries } from "@/lib/content-store";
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
type EdgeCache = { match(r: Request): Promise<Response | undefined>; put(r: Request, res: Response): Promise<void> };
const edgeCache = () => (globalThis as unknown as { caches?: { default?: EdgeCache } }).caches?.default;

/** Public (published) listings are cached at the Cloudflare edge for 60 s, so heavy API traffic reads the
 *  collection document at most once a minute per URL. Draft listings (API key) are never cached. */
export async function GET(request: Request, ctx: { params: Promise<{ type: string }> }) {
  const url = new URL(request.url);
  const cacheable = url.searchParams.get("status") !== "all" && !request.headers.get("authorization");
  const cache = cacheable ? edgeCache() : undefined;
  const key = new Request(url.toString(), { method: "GET" });
  const hit = await cache?.match(key).catch(() => undefined);
  if (hit) return hit;
  const res = await list(request, ctx);
  if (cache && res.status === 200) {
    const copy = new Response(res.clone().body, res);
    copy.headers.set("Cache-Control", "public, max-age=60");
    await cache.put(key, copy).catch(() => {});
  }
  return res;
}

async function list(request: Request, { params }: { params: Promise<{ type: string }> }) {
  const { type: typeSlug } = await params;
  const type = await getContentType(typeSlug);
  if (!type) return NextResponse.json({ error: "Unknown content type" }, { status: 404, headers: cors });

  const url = new URL(request.url);
  const wantAll = url.searchParams.get("status") === "all";
  if (wantAll && !(await verifyApiKey(tokenFromRequest(request), `draft:${typeSlug}`))) {
    return NextResponse.json({ error: "API key required for drafts" }, { status: 401, headers: cors });
  }

  // ?cursor= (empty for the first page) pages at the storage level, newest update first (?order=asc for oldest).
  if (url.searchParams.has("cursor")) {
    const limit = Math.max(1, Math.min(Math.trunc(Number(url.searchParams.get("limit")) || 100), 500));
    const page = await pageEntries(typeSlug, { status: wantAll ? undefined : "published", order: url.searchParams.get("order") === "asc" ? "asc" : "desc", limit, cursor: url.searchParams.get("cursor") || undefined });
    let rows = page.entries;
    if (url.searchParams.get("expand") === "1") rows = await expandRelations(type, rows);
    const entries = rows.map(({ id, slug, status, data, createdAt, updatedAt }) => ({ ...data, id, slug, status, createdAt, updatedAt }));
    return NextResponse.json(
      { type: { slug: type.slug, name: type.name, fields: type.fields }, count: entries.length, nextCursor: page.next ?? null, entries },
      { headers: { ...cors, ...(wantAll ? { "Cache-Control": "private, no-store" } : {}) } },
    );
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
