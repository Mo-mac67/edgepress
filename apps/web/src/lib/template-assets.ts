/** Files of imported templates that the Media library does not hold: stylesheets, fonts and SVG. */
export const TEMPLATE_ASSET_TYPES: Record<string, string> = {
  css: "text/css; charset=utf-8",
  woff2: "font/woff2",
  woff: "font/woff",
  ttf: "font/ttf",
  otf: "font/otf",
  svg: "image/svg+xml",
};
const NAME = /^[0-9a-f]{32}\.(css|woff2|woff|ttf|otf|svg)$/;
/** Storage key of a template file, or null for any other name. */
export function templateAssetKey(name: string): string | null {
  return NAME.test(name) ? `tpl/${name}` : null;
}

const at = (b: Uint8Array, i: number, s: string) => [...s].every((c, j) => b[i + j] === c.charCodeAt(0));
/** Checks that the bytes are what the extension says (text that is CSS or SVG, or a real font file). */
export function validTemplateAsset(ext: string, b: Uint8Array): string | null {
  const limits: Record<string, number> = { css: 2_000_000, svg: 1_000_000, woff2: 3_000_000, woff: 3_000_000, ttf: 3_000_000, otf: 3_000_000 };
  if (!(ext in limits)) return "Unsupported file type";
  if (b.byteLength === 0 || b.byteLength > limits[ext]) return "File too large";
  if (ext === "woff2") return at(b, 0, "wOF2") ? null : "Not a WOFF2 font";
  if (ext === "woff") return at(b, 0, "wOFF") ? null : "Not a WOFF font";
  if (ext === "ttf" || ext === "otf") return at(b, 0, "OTTO") || at(b, 0, "true") || (b[0] === 0 && b[1] === 1 && b[2] === 0 && b[3] === 0) ? null : "Not a font file";
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(b); } catch { return "Not a text file"; }
  if (text.includes("\0")) return "Not a text file";
  if (ext === "svg" && !/<svg[\s>]/i.test(text)) return "Not an SVG image";
  return null;
}
