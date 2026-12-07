import { MEDIA_WIDTHS, mediaAccess, mediaType } from "@/lib/media-security";
import { hasAdminTab } from "@/lib/admin-auth";
import { mediaExists, streamMedia } from "@/lib/media-r2";

function resolveRange(value: string, total: number): { start: number; end: number } | null {
  const parts = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!parts || (!parts[1] && !parts[2])) return null;
  const left = Number(parts[1]);
  const right = Number(parts[2]);
  if (!Number.isSafeInteger(left) || !Number.isSafeInteger(right) || (!parts[1] && right === 0)) return null;
  const start = parts[1] ? left : Math.max(0, total - right);
  const end = parts[1] && parts[2] ? Math.min(right, total - 1) : total - 1;
  return start <= end && start < total ? { start, end } : null;
}

/** Prepends already-read bytes to the rest of a stream, so the object is read from storage only once. */
function prepend(head: Uint8Array, rest: ReadableStreamDefaultReader<Uint8Array>): ReadableStream<Uint8Array> {
  let sentHead = false;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (!sentHead) { sentHead = true; if (head.byteLength) { controller.enqueue(head); return; } }
      const { done, value } = await rest.read();
      if (done) controller.close(); else controller.enqueue(value);
    },
    cancel(reason) { return rest.cancel(reason); },
  });
}
/** Upload keys contain a random id, so their bytes never change: safe to cache for a year. */
const IMMUTABLE_KEY = /(^|\/)[0-9a-f]{8}(-[0-9a-f]{4}){0,3}[0-9a-f-]*\.[a-z0-9]{2,5}$/i;

const WIDTHS: readonly number[] = MEDIA_WIDTHS;
type ImagesBinding = { input(s: ReadableStream): { transform(o: object): { output(o: object): Promise<{ response(): Response }> } } };

/** Resized, re-encoded copy via the Cloudflare Images binding (AVIF or WebP by browser support), edge-cached.
 *  Returns null off Cloudflare or for non-images, and the caller serves the original. */
async function transformed(req: Request, storageKey: string, width: number): Promise<Response | null> {
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    const images = (getCloudflareContext().env as Record<string, unknown>).IMAGES as ImagesBinding | undefined;
    if (!images) return null;
    const w = WIDTHS.find((x) => x >= width) ?? WIDTHS[WIDTHS.length - 1];
    const format = /image\/avif/.test(req.headers.get("accept") ?? "") ? "image/avif" : "image/webp";
    const cacheKey = new Request(new URL(`/api/media/${storageKey}?w=${w}&f=${format.slice(6)}`, req.url).toString());
    const cache = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;
    const hit = await cache?.match(cacheKey);
    // 4.1: a copy cached in another data centre outlives a deleted file only until it is asked for: the original
    // must still exist (one storage HEAD), otherwise the copy is dropped and the request gets a 404.
    if (hit) {
      if (await mediaExists(storageKey)) return hit;
      await cache?.delete(cacheKey).catch(() => false);
      return new Response("Not found", { status: 404 });
    }
    const original = await streamMedia(storageKey);
    if (!original?.body) return null;
    const out = (await (await images.input(original.body).transform({ width: w, fit: "scale-down" }).output({ format, quality: 82 })).response());
    if (!out.ok) return null;
    const res = new Response(out.body, { headers: { "Content-Type": format, "Cache-Control": "public, max-age=31536000, immutable", "Vary": "Accept", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox; default-src 'none'" } });
    await cache?.put(cacheKey, res.clone()).catch(() => {});
    return res;
  } catch {
    return null;
  }
}

/** Serves uploaded media (R2 in prod, fs locally) with Range support so video seeking works. */
export async function GET(req: Request, { params }: { params: Promise<{ key: string[] }> }) {
  const { key } = await params;
  const access = mediaAccess(key);
  if (access === "deny" || (access === "private" && !await hasAdminTab(key[0] === "mockup-src" ? "pages" : "forms"))) return new Response("Not found", { status: 404 });
  const storageKey = key.join("/");
  const width = Number(new URL(req.url).searchParams.get("w"));
  if (access === "public" && width > 0 && /\.(jpe?g|png|webp|avif|gif)$/i.test(storageKey) && !req.headers.get("range")) {
    const resized = await transformed(req, storageKey, width);
    if (resized) return resized;
  }
  try {
    // Detect the real type from the first bytes (never trusting stored metadata). Whole-object requests read
    // storage once: the sniffed bytes are streamed back in front of the rest.
    const rangeHeader = req.headers.get("range");
    const whole = rangeHeader === null ? await streamMedia(storageKey) : null;
    const prefix = whole ?? await streamMedia(storageKey, { start: 0, end: 15 });
    if (!prefix?.body) return new Response("Not found", { status: 404 });
    const total = prefix.size;
    const reader = prefix.body.getReader();
    let head = new Uint8Array(0);
    while (head.byteLength < Math.min(16, total)) {
      const { done, value } = await reader.read();
      if (done) break;
      const next = new Uint8Array(head.byteLength + value.byteLength);
      next.set(head); next.set(value, head.byteLength); head = next;
    }
    if (!whole) await reader.cancel().catch(() => {});
    const detected = mediaType(head);
    const attachment = access === "private" || !detected || detected === "application/pdf";
    const etag = `W/"${total}-${Buffer.from(storageKey).toString("base64url").slice(-24)}"`;
    const cacheable = access === "public" && IMMUTABLE_KEY.test(storageKey);
    const common = {
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'",
      ...(attachment ? { "Content-Disposition": "attachment" } : {}),
      "Content-Type": attachment ? "application/octet-stream" : detected!,
      "Accept-Ranges": "bytes",
      "Cache-Control": access === "private" ? "private, no-store" : cacheable ? "public, max-age=31536000, immutable" : "public, max-age=300",
      ...(access === "private" ? {} : { ETag: etag }),
    };
    if (access !== "private" && req.headers.get("if-none-match") === etag) {
      await reader.cancel().catch(() => {});
      return new Response(null, { status: 304, headers: common });
    }

    const range = rangeHeader === null ? undefined : resolveRange(rangeHeader, total);
    if (range === null) return new Response(null, { status: 416, headers: { ...common, "Content-Range": `bytes */${total}` } });

    if (whole) return new Response(prepend(head, reader), { status: 200, headers: { ...common, "Content-Length": String(total) } });
    const media = total <= head.byteLength ? null : await streamMedia(storageKey, range);
    if (total > head.byteLength && (!media?.body || media.size !== total)) {
      await media?.body?.cancel().catch(() => {});
      return new Response("Not found", { status: 404 });
    }
    const body = media?.body ?? (range ? head.slice(range.start, range.end + 1) : head);
    const length = range ? range.end - range.start + 1 : total;
    return new Response(body, {
      status: range ? 206 : 200,
      headers: {
        ...common,
        "Content-Length": String(length),
        ...(range ? { "Content-Range": `bytes ${range.start}-${range.end}/${total}` } : {}),
      },
    });
  } catch (error) {
    console.error("[media] read failed", error instanceof Error ? error.name : "Unknown error");
    return new Response("Media unavailable", { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
