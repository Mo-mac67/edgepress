/**
 * WordPress block editor (Gutenberg) → EdgePress blocks.
 *
 * Gutenberg stores blocks as HTML with comment delimiters: `<!-- wp:name {"attr":1} -->html<!-- /wp:name -->`
 * or `<!-- wp:name /-->`. This converter maps the common core blocks to native EdgePress blocks so the page is
 * editable after a migration. Anything it cannot map faithfully (plugin blocks, shortcodes) is reported, and
 * the caller keeps the page as HTML instead, so nothing is lost or silently changed.
 *
 * Pure and dependency-free.
 */

/** `parts` keeps text and child blocks in document order; `html` is the block's own text only. */
export type GbBlock = { name: string; attrs: Record<string, unknown>; inner: GbBlock[]; html: string; parts: (string | GbBlock)[] };
export type ConvertedBlock = { type: string; data: Record<string, unknown> };
export type Conversion = { blocks: ConvertedBlock[]; unsupported: string[]; simplified: string[] };

const OPEN = /<!--\s+(\/)?wp:([a-z][a-z0-9_-]*(?:\/[a-z][a-z0-9_-]*)?)(\s+(\{[\s\S]*?\}))?\s+(\/)?-->/g;

/** Parses block-delimited content into a tree. Text outside any block becomes a "freeform" block. */
export function parseBlocks(content: string): GbBlock[] {
  const root: GbBlock = { name: "root", attrs: {}, inner: [], html: "", parts: [] };
  const stack: { block: GbBlock }[] = [{ block: root }];
  let last = 0;
  const pushText = (text: string) => {
    if (!text.trim()) return;
    const top = stack[stack.length - 1].block;
    if (top === root) top.inner.push({ name: "freeform", attrs: {}, inner: [], html: text, parts: [text] });
    else { top.html += text; top.parts.push(text); }
  };
  let m: RegExpExecArray | null;
  OPEN.lastIndex = 0;
  while ((m = OPEN.exec(content))) {
    pushText(content.slice(last, m.index));
    last = OPEN.lastIndex;
    const [, closing, rawName, , json, selfClosing] = m;
    const name = rawName.includes("/") ? rawName : `core/${rawName}`;
    if (closing) {
      // Close the nearest open block with this name (tolerates stray closers).
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].block.name === name) { stack.length = i; break; }
      }
      continue;
    }
    let attrs: Record<string, unknown> = {};
    if (json) { try { const v = JSON.parse(json); if (v && typeof v === "object" && !Array.isArray(v)) attrs = v; } catch { /* keep empty */ } }
    const block: GbBlock = { name, attrs, inner: [], html: "", parts: [] };
    const parent = stack[stack.length - 1].block;
    parent.inner.push(block);
    if (parent !== root) parent.parts.push(block);
    if (!selfClosing) stack.push({ block });
  }
  pushText(content.slice(last));
  return root.inner;
}

export const hasBlocks = (content: string) => /<!--\s+wp:[a-z]/.test(content);

/** Removes the block comments, leaving the HTML WordPress would render. */
export function stripBlockComments(content: string): string {
  return content.replace(/<!--\s+\/?wp:[\s\S]*?-->\s*/g, "");
}

/** WordPress's wpautop, simplified: blank lines become paragraphs, single newlines <br>. For classic content. */
export function autop(text: string): string {
  if (!text.trim()) return "";
  if (/<(p|div|h[1-6]|ul|ol|table|blockquote|figure|section)\b/i.test(text) && !/\n\s*\n/.test(text)) return text;
  const blockTag = /^\s*<(\/?)(p|div|h[1-6]|ul|ol|li|table|thead|tbody|tr|td|th|blockquote|figure|figcaption|pre|section|hr|img|iframe)\b/i;
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk) => (blockTag.test(chunk) ? chunk : `<p>${chunk.replace(/\n/g, "<br>\n")}</p>`))
    .join("\n");
}

const attr = (html: string, tag: string, name: string): string | undefined => {
  const m = new RegExp(`<${tag}\\b[^>]*\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(html);
  return m ? (m[2] ?? m[3]) : undefined;
};
const inside = (html: string, tag: string): string | undefined => new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "i").exec(html)?.[1];
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

/** Blocks whose HTML is kept as rich text, merged with their neighbours. */
const RICH = new Set([
  "core/paragraph", "core/heading", "core/list", "core/list-item", "core/quote", "core/pullquote", "core/table",
  "core/preformatted", "core/code", "core/verse", "core/details", "core/freeform", "freeform", "core/buttons",
  "core/button", "core/html", "core/more", "core/nextpage", "core/footnotes",
]);
/** Layout containers: their content is kept, their layout (columns, backgrounds) is simplified. */
const CONTAINERS = new Set(["core/columns", "core/column", "core/group", "core/cover", "core/media-text", "core/row", "core/stack"]);

/** Full rendered HTML of a block, with its inner blocks in place. */
function renderHtml(b: GbBlock): string {
  return b.parts.map((p) => (typeof p === "string" ? p : renderHtml(p))).join("");
}

/**
 * Converts Gutenberg content. `media(id)` maps an attachment id (from block attributes) to its URL when known.
 */
export function convertBlocks(content: string, media: (id: string) => string | undefined = () => undefined): Conversion {
  const out: ConvertedBlock[] = [];
  const unsupported = new Set<string>();
  const simplified = new Set<string>();
  let rich = "";
  const flush = () => {
    const html = rich.trim();
    if (html) out.push({ type: "richtext", data: { html } });
    rich = "";
  };

  const visit = (b: GbBlock) => {
    if (b.name === "freeform") { rich += autop(b.html); return; }
    if (b.name === "core/html") { rich += renderHtml(b); simplified.add("custom HTML is shown as formatted text"); return; }
    if (RICH.has(b.name)) { rich += renderHtml(b); return; }
    if (CONTAINERS.has(b.name)) {
      simplified.add(`${b.name.replace("core/", "")} layout`);
      if (b.name === "core/cover" || b.name === "core/media-text") {
        const src = attr(b.html, "img", "src") ?? (typeof b.attrs.url === "string" ? b.attrs.url : undefined) ?? (b.attrs.mediaId ? media(String(b.attrs.mediaId)) : undefined);
        if (src) { flush(); out.push({ type: "image", data: { image: src, caption: { en: "", fr: "" } } }); }
      }
      for (const child of b.inner) visit(child);
      return;
    }
    switch (b.name) {
      case "core/image": {
        const html = renderHtml(b);
        const src = attr(html, "img", "src") ?? (b.attrs.id ? media(String(b.attrs.id)) : undefined);
        if (!src) return;
        flush();
        const caption = text(inside(html, "figcaption") ?? "");
        out.push({ type: "image", data: { image: src, caption: { en: caption, fr: caption } } });
        return;
      }
      case "core/gallery": {
        const html = renderHtml(b);
        const items: { image: string; title: Record<string, string>; caption: Record<string, string>; href: string }[] = [];
        const re = /<figure\b[^>]*>([\s\S]*?)<\/figure>|<img\b[^>]*>/gi;
        let m: RegExpExecArray | null;
        while ((m = re.exec(html))) {
          const part = m[0];
          const src = attr(part, "img", "src");
          if (!src || items.some((i) => i.image === src)) continue;
          const cap = text(inside(part, "figcaption") ?? "");
          items.push({ image: src, title: { en: "", fr: "" }, caption: { en: cap, fr: cap }, href: "" });
        }
        if (!items.length) return;
        flush();
        out.push({ type: "gallery", data: { title: { en: "", fr: "" }, subtitle: { en: "", fr: "" }, items } });
        return;
      }
      case "core/embed": case "core-embed/youtube": case "core-embed/vimeo": case "core-embed/twitter": {
        const url = typeof b.attrs.url === "string" ? b.attrs.url : text(inside(b.html, "div") ?? b.html);
        if (!/^https:\/\//.test(url)) { unsupported.add(b.name); return; }
        flush();
        const caption = text(inside(b.html, "figcaption") ?? "");
        out.push({ type: "embed", data: { url, title: { en: "", fr: "" }, caption: { en: caption, fr: caption } } });
        return;
      }
      case "core/video": {
        const src = attr(b.html, "video", "src");
        if (!src) return;
        flush();
        out.push({ type: "video", data: { src, poster: attr(b.html, "video", "poster") ?? "", title: { en: "", fr: "" }, caption: { en: "", fr: "" } } });
        return;
      }
      case "core/separator": case "core/spacer": {
        flush();
        out.push({ type: "spacer", data: { size: "md" } });
        return;
      }
      case "core/shortcode":
        unsupported.add(`shortcode ${text(b.html).slice(0, 40)}`);
        return;
      default:
        if (b.name.startsWith("core-embed/")) { unsupported.add(b.name); return; }
        unsupported.add(b.name);
    }
  };

  for (const b of parseBlocks(content)) visit(b);
  // Shortcodes in classic content cannot render here either.
  for (const m of content.matchAll(/\[([a-z][a-z0-9_-]{1,40})(\s[^\]]*)?\]/gi)) {
    if (!/^(caption|embed)$/i.test(m[1])) unsupported.add(`shortcode [${m[1]}]`);
  }
  flush();
  return { blocks: out, unsupported: [...unsupported], simplified: [...simplified] };
}
