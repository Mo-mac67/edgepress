/**
 * Clone helpers for HTML: plain rich text from a captured section (headings, paragraphs, lists, links and
 * pictures in their order, without the source site's wrappers and classes), and address rewriting.
 */
import { Parser } from "htmlparser2";

const KEEP = new Set("h1 h2 h3 h4 h5 h6 p ul ol li a strong b em i u blockquote br hr img figure figcaption table thead tbody tr td th pre code small sub sup".split(" "));
const DROP = new Set("script style noscript template svg button form input select textarea nav iframe video audio canvas object".split(" "));
const VOID = new Set("br hr img".split(" "));
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The section's text content as simple HTML, in document order. Block-level wrappers become paragraph breaks. */
export function richFromSection(html: string): string {
  const out: string[] = [];
  const stack: string[] = [];
  let dropping = 0, pending = "";
  const flushText = () => { const t = pending.replace(/\s+/g, " "); if (t.trim()) out.push(esc(t)); pending = ""; };
  const inBlock = () => stack.some((t) => /^(p|li|h[1-6]|blockquote|td|th|figcaption|pre|a)$/.test(t));
  const parser = new Parser({
    onopentag(name, attrs) {
      if (dropping || DROP.has(name)) { if (!VOID.has(name)) dropping++; return; }
      if (!KEEP.has(name)) {
        // A wrapper ends a run of loose text: it becomes its own paragraph.
        if (/^(div|section|article|header|footer|main|aside)$/.test(name) && !inBlock()) { flushText(); }
        if (!VOID.has(name)) stack.push("");
        return;
      }
      flushText();
      if (name === "img") { if (attrs.src && /^(https?:|\/)/.test(attrs.src)) out.push(`<img src="${esc(attrs.src)}" alt="${esc(attrs.alt ?? "")}">`); return; }
      if (name === "a") { const href = attrs.href ?? ""; out.push(/^(https?:|\/|#|mailto:|tel:)/i.test(href) ? `<a href="${esc(href)}">` : "<a>"); stack.push("a"); return; }
      const tag = name === "b" ? "strong" : name === "i" ? "em" : name;
      out.push(`<${tag}>`);
      if (!VOID.has(name)) stack.push(tag);
    },
    ontext(text) { if (!dropping) pending += text; },
    onclosetag(name) {
      if (VOID.has(name)) return;
      if (dropping) { dropping--; return; }
      const top = stack.pop();
      if (top === undefined) return;
      if (!top) { if (/^(div|section|article|header|footer|main|aside)$/.test(name) && !inBlock()) flushText(); return; }
      flushText();
      out.push(`</${top}>`);
    },
  }, { decodeEntities: true, lowerCaseTags: true });
  parser.write(String(html ?? ""));
  parser.end();
  flushText();
  // Loose text outside paragraphs gets one; empty elements go.
  let result = "", depth = 0;
  for (const part of out) {
    if (/^<(h[1-6]|p|ul|ol|blockquote|table|figure|pre|hr)\b/.test(part)) depth++;
    if (/^<\/(h[1-6]|p|ul|ol|blockquote|table|figure|pre)>/.test(part)) depth = Math.max(0, depth - 1);
    result += !part.startsWith("<") && depth === 0 ? `<p>${part.trim()}</p>` : part;
    if (part === "<hr>") depth = Math.max(0, depth - 1);
  }
  return result.replace(/<(p|li|h[1-6]|strong|em|a)>\s*<\/\1>/g, "").replace(/(<br>\s*){3,}/g, "<br><br>").trim();
}

/** Replaces every address in `text` found in `map` (source URL → new URL), longest first. */
export function rewriteUrls(text: string, map: Map<string, string>): string {
  if (!text || !map.size) return text;
  let out = text;
  for (const [from, to] of [...map].sort((a, b) => b[0].length - a[0].length)) {
    if (!from || from === to) continue;
    out = out.split(from).join(to);
    // The same address with & written as &amp; inside HTML attributes.
    if (from.includes("&")) out = out.split(from.replace(/&/g, "&amp;")).join(to);
  }
  return out;
}

/** Applies `fix` to every string inside a value (block data), keeping its shape. */
export function mapStrings<T>(value: T, fix: (s: string) => string): T {
  if (typeof value === "string") return fix(value) as T;
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, fix)) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, fix)])) as T;
  return value;
}
