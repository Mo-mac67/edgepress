import { streamMedia } from "@/lib/media-r2";
import { TEMPLATE_ASSET_TYPES, templateAssetKey } from "@/lib/template-assets";

/**
 * Stylesheets, fonts and SVG of imported templates. The name is the file's own hash, so the bytes never change
 * (cached for a year). Fonts are fetched from the isolated page frame with CORS, hence the open origin; the
 * sandbox CSP keeps an SVG opened on its own from running anything.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const key = templateAssetKey(name);
  if (!key) return new Response("Not found", { status: 404 });
  const file = await streamMedia(key).catch(() => null);
  if (!file?.body) return new Response("Not found", { status: 404 });
  return new Response(file.body, {
    headers: {
      "Content-Type": TEMPLATE_ASSET_TYPES[name.split(".").pop()!],
      "Content-Length": String(file.size),
      "Cache-Control": "public, max-age=31536000, immutable",
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
    },
  });
}
