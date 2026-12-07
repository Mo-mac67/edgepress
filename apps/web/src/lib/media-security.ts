export function mediaType(b: Uint8Array): string | null {
  const at = (i: number, str: string) => [...str].every((c, j) => b[i+j] === c.charCodeAt(0));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 137 && at(1,"PNG\r\n\x1a\n")) return "image/png";
  if (at(0,"GIF87a") || at(0,"GIF89a")) return "image/gif";
  if (at(0,"RIFF") && at(8,"WEBP")) return "image/webp";
  if (at(0,"%PDF-")) return "application/pdf";
  if (at(4,"ftyp") && (at(8,"avif") || at(8,"avis"))) return "image/avif";
  if (at(4,"ftyp")) return "video/mp4";
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "video/webm";
  if (at(0,"RIFF") && at(8,"WAVE")) return "audio/wav";
  if (at(0,"ID3") || (b[0] === 255 && (b[1] & 224) === 224)) return "audio/mpeg";
  if (at(0,"OggS")) return "audio/ogg";
  if (at(0,"fLaC")) return "audio/flac";
  // 3.8: web fonts (theme typography, cloned sites) and SVG (stored only after sanitizeSvg, which always writes "<svg ").
  if (at(0,"wOF2")) return "font/woff2";
  if (at(0,"wOFF")) return "font/woff";
  if (at(0,"OTTO")) return "font/otf";
  if (b[0] === 0 && b[1] === 1 && b[2] === 0 && b[3] === 0) return "font/ttf";
  if (at(0,"<svg ") || at(0,"<svg>")) return "image/svg+xml";
  return null;
}

export function mediaExtension(type: string): string {
  return type === "audio/mpeg" ? "mp3" : type === "image/svg+xml" ? "svg" : type.split("/")[1];
}

/** An upload that looks like SVG text (optional BOM, XML declaration, comments, doctype before <svg). */
export function looksLikeSvg(b: Uint8Array): boolean {
  const head = new TextDecoder().decode(b.subarray(0, 1024)).replace(/^\uFEFF/, "").trimStart();
  return /^(?:(?:<\?xml[^>]*>|<!--[\s\S]*?-->|<!DOCTYPE svg[^>[]*(?:\[[\s\S]*?\])?\s*>)\s*)*<svg[\s>]/i.test(head);
}

/* Widths offered for resized images: a short fixed list keeps "unique transformations" (the free-plan quota
   unit, 5,000/month) small, because every page asks for the same few sizes. */
export const MEDIA_WIDTHS = [160, 320, 640, 960, 1280, 1920] as const;
export const MEDIA_FORMATS = ["avif", "webp"] as const;
/** The cache addresses of a file's resized copies (deleted with the file, 4.1). */
export const resizedCacheUrls = (origin: string, key: string) => MEDIA_WIDTHS.flatMap((w) => MEDIA_FORMATS.map((f) => `${origin}/api/media/${key}?w=${w}&f=${f}`));

const publicExtension = /\.(?:jpe?g|png|gif|webp|avif|svg|woff2?|ttf|otf|mp4|webm|mov|m4v|mp3|wav|m4a|ogg|oga|aac|flac|ogv|pdf)$/i;

export function mediaAccess(key: string[]): "public" | "private" | "deny" {
  if (key.some(x => !/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(x) || x.endsWith(".type"))) return "deny";
  if (key.length === 3 && key[0] === "form-uploads") return "private";
  // 4.1: the mockup images a site was built from are the owner's working files, not public media.
  if (key.length === 2 && key[0] === "mockup-src" && /^[0-9a-f]{32}\.(png|jpe?g|webp|gif)$/.test(key[1])) return "private";
  // 4.1.2: KingsPro sites kept their design previews in a folder; their pages link to them.
  const name = key.length === 1 ? key[0] : key.length === 2 && (key[0] === "wp-import" || key[0] === "design-previews") ? key[1] : undefined;
  if (name && publicExtension.test(name)) return "public";
  return "deny";
}
