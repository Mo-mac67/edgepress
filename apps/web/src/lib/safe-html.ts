import { Parser } from "htmlparser2";

/**
 * HTML sanitizer for untrusted content (team members, imports, AI output). Real parser, balanced output.
 * - Allowlisted elements/attributes only; script/style/template/object/etc. are dropped WITH their content.
 * - Media (picture/source/video/audio/track) allowed with https or same-origin URLs.
 * - iframe only for YouTube/Vimeo embeds, always sandboxed and lazy.
 * - style limited to harmless typography/spacing properties; positioning and overlays are removed.
 * - class tokens that create fixed/absolute overlays are removed; ids are prefixed (no DOM clobbering).
 */
const ALLOWED = new Set(("p div span section article header footer nav main aside h1 h2 h3 h4 h5 h6 ul ol li dl dt dd blockquote pre code " +
  "b strong em i u s del mark small sub sup br hr table thead tbody tfoot tr td th caption a img figure figcaption details summary " +
  "picture source video audio track iframe").split(" "));
const VOID = new Set("br hr img source track".split(" "));
const DROP_WITH_CONTENT = new Set("script style template object embed noscript textarea title head select option svg math frameset noembed".split(" "));
const GLOBAL_ATTRS = new Set("class title lang dir role".split(" "));
const TAG_ATTRS: Record<string, string[]> = {
  a: ["href", "target", "rel"], img: ["src", "alt", "width", "height", "loading", "srcset", "sizes"],
  td: ["colspan", "rowspan"], th: ["colspan", "rowspan", "scope"], details: ["open"], ol: ["start", "reversed"],
  source: ["src", "srcset", "type", "media", "sizes"], video: ["src", "poster", "controls", "muted", "loop", "playsinline", "width", "height", "preload"],
  audio: ["src", "controls", "loop", "preload"], track: ["src", "kind", "srclang", "label", "default"],
  iframe: ["src", "width", "height", "title", "allowfullscreen"],
};
const URL_ATTRS = new Set(["href", "src", "poster"]);
const ROLES = new Set("button link img presentation note region navigation list listitem heading figure separator".split(" "));
const EMBED = /^https:\/\/(www\.youtube(-nocookie)?\.com\/embed\/|player\.vimeo\.com\/video\/)[\w-]+([?#][^\s"'<>]*)?$/i;
const STYLE_PROPS = new Set("text-align color background-color font-weight font-style text-decoration margin margin-top margin-bottom margin-left margin-right padding padding-top padding-bottom padding-left padding-right width max-width".split(" "));
const OVERLAY_CLASS = /^(?:[a-z]+:)*-?(fixed|absolute|sticky|inset-.*|z-.*|top-.*|bottom-.*|left-.*|right-.*|translate-.*|h-screen|w-screen|min-h-screen|pointer-events-none|opacity-0|invisible)$/i;

/* Exact sections (3.8) may carry inline SVG drawings: shapes, gradients and text only. No <use> to other files,
   no <foreignObject>, no <script>/<animate>/<set>, no event attributes; href only to a fragment in the same drawing. */
const SVG_TAGS = new Set(("svg g path circle ellipse line polyline polygon rect defs lineargradient radialgradient stop clippath " +
  "mask symbol use title desc text tspan pattern").split(" "));
const SVG_CASE: Record<string, string> = { lineargradient: "linearGradient", radialgradient: "radialGradient", clippath: "clipPath" };
const SVG_ATTRS = new Set(("viewbox xmlns d fill stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray stroke-opacity fill-opacity " +
  "fill-rule clip-rule opacity cx cy r rx ry x y x1 y1 x2 y2 width height points transform offset stop-color stop-opacity " +
  "gradientunits gradienttransform patternunits preserveaspectratio font-size font-weight font-family text-anchor dominant-baseline " +
  "clip-path mask href xlink:href vector-effect").split(" "));
const SVG_ATTR_CASE: Record<string, string> = { viewbox: "viewBox", gradientunits: "gradientUnits", gradienttransform: "gradientTransform", patternunits: "patternUnits", preserveaspectratio: "preserveAspectRatio" };

export interface SafeHtmlOptions {
  /** Keep inline SVG drawings (exact sections). */
  svg?: boolean;
  /** The output sits in a box that contains positioned children (contain: paint), so layout classes may stay. */
  contained?: boolean;
}

function cleanSvgAttrs(attrs: Record<string, string>): string {
  const out: string[] = [];
  for (const [rawName, rawValue] of Object.entries(attrs)) {
    const name = rawName.toLowerCase(), value = (rawValue ?? "").trim();
    if (name === "class") { if (/^[\w\s-]{1,200}$/.test(value)) out.push(`class="${esc(value)}"`); continue; }
    if (name === "id") { if (/^[\w-]{1,64}$/.test(value)) out.push(`id="u-${esc(value)}"`); continue; }
    if (name.startsWith("aria-") && /^aria-[a-z]+$/.test(name)) { out.push(`${name}="${esc(value)}"`); continue; }
    if (name === "role") { if (value === "img" || value === "presentation") out.push(`role="${value}"`); continue; }
    if (!SVG_ATTRS.has(name)) continue;
    if (/javascript:|data:|expression|[<>\\]/i.test(value)) continue;
    if (name === "href" || name === "xlink:href") { if (/^#[\w-]{1,64}$/.test(value)) out.push(`href="#u-${esc(value.slice(1))}"`); continue; }
    // References to other parts of the drawing: url(#id) only.
    if (/url\(/i.test(value) && !/^url\(#[\w-]{1,64}\)$/.test(value)) continue;
    out.push(`${SVG_ATTR_CASE[name] ?? name}="${esc(value.replace(/url\(#/g, "url(#u-"))}"`);
  }
  return out.length ? " " + out.join(" ") : "";
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function safeUrl(value: string, attr: string): string | null {
  const v = value.trim();
  if (/[\u0000-\u001f\\]/.test(v)) return null;
  if (/^(https:\/\/|http:\/\/)[^\s]+$/i.test(v) || /^\/(?![\/\\])[^\s]*$/.test(v)) return v;
  if (attr === "href" && /^(#[\w-]*|mailto:[^\s]+|tel:[+\d\s()-]+)$/i.test(v)) return v.startsWith("#") && v.length > 1 ? "#u-" + v.slice(1) : v;
  return null;
}
function safeStyle(value: string): string | null {
  const kept: string[] = [];
  for (const decl of value.split(";")) {
    const i = decl.indexOf(":");
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim().toLowerCase(), val = decl.slice(i + 1).trim();
    if (STYLE_PROPS.has(prop) && val && !/url\s*\(|expression|javascript:|[<>\\]|@import/i.test(val)) kept.push(`${prop}: ${val}`);
  }
  return kept.length ? kept.join("; ") : null;
}
function cleanAttrs(tag: string, attrs: Record<string, string>, opts: SafeHtmlOptions = {}): string | null {
  const out: string[] = [];
  const allowed = new Set([...GLOBAL_ATTRS, ...(TAG_ATTRS[tag] ?? [])]);
  for (const [rawName, rawValue] of Object.entries(attrs)) {
    const name = rawName.toLowerCase(), value = rawValue ?? "";
    if (name.startsWith("aria-") && /^aria-[a-z]+$/.test(name)) { out.push(`${name}="${esc(value)}"`); continue; }
    if (name === "id") { if (/^[\w-]{1,64}$/.test(value)) out.push(`id="u-${esc(value)}"`); continue; }
    if (name === "style") { const s = safeStyle(value); if (s) out.push(`style="${esc(s)}"`); continue; }
    if (!allowed.has(name)) continue;
    if (name === "role" && !ROLES.has(value.toLowerCase())) continue;
    if (name === "class") { const cls = value.split(/\s+/).filter((c) => c && (opts.contained || !OVERLAY_CLASS.test(c))).join(" "); if (cls) out.push(`class="${esc(cls)}"`); continue; }
    if (name === "target") { if (value === "_blank") out.push('target="_blank"'); continue; }
    if (name === "rel") continue; // set below
    if (name === "srcset") { if (value.split(",").every((part) => safeUrl(part.trim().split(/\s+/)[0] ?? "", "src"))) out.push(`srcset="${esc(value)}"`); continue; }
    if (URL_ATTRS.has(name)) {
      const url = safeUrl(value, name);
      if (tag === "iframe" ? !EMBED.test(value.trim()) : !url) { if (tag === "iframe") return null; continue; }
      out.push(`${name}="${esc(url ?? value.trim())}"`);
      continue;
    }
    out.push(value === "" ? name : `${name}="${esc(value)}"`);
  }
  if (tag === "iframe") {
    if (!out.some((a) => a.startsWith("src="))) return null;
    out.push('sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"', 'loading="lazy"', 'referrerpolicy="strict-origin-when-cross-origin"');
  }
  if (tag === "a" && out.includes('target="_blank"')) out.push('rel="noopener noreferrer nofollow"');
  return out.length ? " " + out.join(" ") : "";
}

/**
 * A standalone SVG file for the media library (3.8): the drawing only, through the same allowlist as inline
 * section SVG. Returns "" when nothing drawable is left. The result always starts with "<svg ".
 */
export function sanitizeSvg(input: string): string {
  const src = String(input ?? "").replace(/^\uFEFF/, "").replace(/<\?xml[^>]*>/i, "").replace(/<!DOCTYPE[^>[]*(\[[\s\S]*?\])?\s*>/i, "");
  const start = src.search(/<svg[\s>]/i);
  if (start < 0) return "";
  const out = safeHtml(src.slice(start), { svg: true }).trim();
  const m = /^<svg(\s[^>]*)?>/.exec(out);
  if (!m || !/<(path|circle|rect|ellipse|line|polyline|polygon|text|use|g)\b/.test(out)) return "";
  // Keep only the first <svg> element, with the SVG namespace so it renders as a file.
  const end = out.lastIndexOf("</svg>");
  let svg = out.slice(0, end + 6);
  svg = svg.replace(/^<svg(\s[^>]*)?>/, (_t, attrs = "") => `<svg${/\sxmlns=/.test(attrs) ? "" : ' xmlns="http://www.w3.org/2000/svg"'}${attrs.replace(/\s?focusable="false"/, "")}>`);
  return svg.startsWith("<svg ") ? svg : "";
}

export function safeHtml(input: string, opts: SafeHtmlOptions = {}): string {
  const out: string[] = [];
  const stack: string[] = [];
  let dropping = 0;
  let inSvg = 0;
  const parser = new Parser({
    onopentag(name, attrs) {
      const tag = name.toLowerCase();
      if (opts.svg && !dropping && (tag === "svg" || inSvg)) {
        if (!SVG_TAGS.has(tag)) { if (!VOID.has(tag)) dropping++; return; } // foreignObject, script, animate, image…: dropped with content
        const real = SVG_CASE[tag] ?? tag;
        out.push(`<${real}${cleanSvgAttrs(attrs)}${tag === "svg" && !inSvg ? ' focusable="false"' : ""}>`);
        stack.push(real);
        inSvg++;
        return;
      }
      if (dropping || DROP_WITH_CONTENT.has(tag)) { if (!VOID.has(tag)) dropping++; return; }
      if (!ALLOWED.has(tag)) { if (!VOID.has(tag)) stack.push(""); return; } // unwrap: keep children as text/markup
      const a = cleanAttrs(tag, attrs, opts);
      if (a === null) { if (!VOID.has(tag)) { dropping++; } return; } // e.g. iframe to a non-embed host: drop entirely
      out.push(`<${tag}${a}>`);
      if (!VOID.has(tag)) stack.push(tag);
    },
    ontext(text) {
      if (!dropping) out.push(esc(text).replace(/&amp;(#?\w+;)/g, "&$1"));
    },
    onclosetag(name, isImplied) {
      const tag = name.toLowerCase();
      if (VOID.has(tag)) return;
      if (dropping) { dropping--; return; }
      void isImplied;
      const top = stack.pop();
      if (top) out.push(`</${top}>`);
      if (inSvg && top && (SVG_TAGS.has(top.toLowerCase()))) inSvg--;
    },
  }, { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true, recognizeSelfClosing: true });
  parser.write(String(input ?? ""));
  parser.end();
  while (stack.length) { const top = stack.pop(); if (top) out.push(`</${top}>`); }
  return out.join("");
}
