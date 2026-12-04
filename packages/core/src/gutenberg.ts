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
  "core/preformatted", "core/code", "core/verse", "core/details", "core/freeform", "freeform",
  "core/button", "core/html", "core/more", "core/nextpage", "core/footnotes",
]);
/** Layout containers: their content is kept, their layout (backgrounds, spacing) is simplified. 3.8: columns
 *  become a Columns block, cover a Hero block, buttons a Buttons block. */
const CONTAINERS = new Set(["core/column", "core/group", "core/media-text", "core/row", "core/stack"]);
const L = (v: string) => ({ en: v, fr: v });
/** Layouts EdgePress columns offer, by relative widths. */
const LAYOUTS: Record<number, string[]> = { 2: ["1-1", "1-2", "2-1", "1-3", "3-1", "2-3", "3-2"], 3: ["1-1-1", "1-2-1", "2-1-1", "1-1-2"], 4: ["1-1-1-1"] };
/** The column layout closest to WordPress widths ("33.33%", "66.66%"; missing widths share what is left). */
export function columnLayout(widths: (string | undefined)[]): string {
  const n = Math.min(Math.max(widths.length, 2), 4);
  const given = widths.slice(0, n).map((w) => (typeof w === "string" && /^\d+(\.\d+)?%$/.test(w.trim()) ? parseFloat(w) : NaN));
  const known = given.filter((x) => !Number.isNaN(x));
  const rest = Math.max(0, 100 - known.reduce((a, b) => a + b, 0)) / Math.max(1, given.length - known.length);
  const share = given.map((x) => (Number.isNaN(x) ? rest || 100 / n : x));
  let best = LAYOUTS[n][0], err = Infinity;
  for (const l of LAYOUTS[n]) {
    const parts = l.split("-").map(Number), sum = parts.reduce((a, b) => a + b, 0);
    const e = parts.reduce((acc, p, i) => acc + Math.abs((p / sum) * 100 - share[i]), 0);
    if (e < err) { err = e; best = l; }
  }
  return best;
}

/** Shortcodes cannot run outside WordPress: the tags are removed (enclosed text stays), and each is reported. */
export function stripShortcodes(html: string): { html: string; removed: string[] } {
  const removed = new Set<string>();
  const out = html.replace(/\[(\/?)([a-z][a-z0-9_-]{1,40})(\s[^\]]*)?\/?\]/gi, (m, close: string, name: string) => {
    if (/^(caption|wp_caption)$/i.test(name)) return ""; // the picture and its caption text stay
    if (!close) removed.add(name.toLowerCase());
    return "";
  });
  return { html: out, removed: [...removed] };
}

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

  // Inside a column, blocks go to that column instead of the page.
  let sink: ConvertedBlock[] = out;
  const push = (blk: ConvertedBlock) => sink.push(blk);
  const flushTo = () => { const html = rich.trim(); if (html) push({ type: "richtext", data: { html } }); rich = ""; };

  const buttonsOf = (html: string) => {
    const items: { label: Record<string, string>; href: string; variant: string; newTab: boolean }[] = [];
    for (const m of html.matchAll(/<div\b[^>]*class="[^"]*wp-block-button\b([^"]*)"[^>]*>\s*<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
      const href = /\shref\s*=\s*"([^"]*)"/i.exec(m[2])?.[1] ?? "";
      const label = text(m[3]);
      if (label) items.push({ label: L(label), href: /^(https?:\/\/|\/|#|mailto:|tel:)/.test(href) ? href : "", variant: /is-style-outline/.test(m[1]) ? "secondary" : "primary", newTab: /target\s*=\s*"_blank"/i.test(m[2]) });
    }
    return items;
  };

  const visit = (b: GbBlock) => {
    if (b.name === "freeform") { rich += autop(b.html); return; }
    if (b.name === "core/buttons") {
      const items = buttonsOf(renderHtml(b));
      if (!items.length) return;
      flushTo();
      const align = b.attrs.layout && typeof b.attrs.layout === "object" ? (b.attrs.layout as Record<string, unknown>).justifyContent : undefined;
      push({ type: "buttons", data: { items, align: align === "center" ? "center" : align === "right" ? "end" : "start", size: "m" } });
      return;
    }
    if (b.name === "core/columns" && sink === out) {
      flushTo();
      const cols = b.inner.filter((c) => c.name === "core/column");
      const blocks: ConvertedBlock[][] = [];
      for (const col of cols.slice(0, 4)) {
        sink = [];
        for (const child of col.inner) visit(child);
        flushTo();
        blocks.push(sink);
      }
      // A fifth column and beyond join the fourth.
      for (const col of cols.slice(4)) { sink = blocks[3]; for (const child of col.inner) visit(child); flushTo(); }
      sink = out;
      if (blocks.length < 2) { for (const x of blocks.flat()) out.push(x); return; }
      out.push({ type: "columns", data: { layout: columnLayout(cols.slice(0, 4).map((c) => (typeof c.attrs.width === "string" ? c.attrs.width : undefined))), gap: "m", valign: b.attrs.verticalAlignment === "center" ? "center" : b.attrs.verticalAlignment === "bottom" ? "end" : "start", stack: "mobile", columns: blocks.map((x) => ({ blocks: x })) } });
      return;
    }
    if (b.name === "core/cover" && sink === out) {
      const html = renderHtml(b);
      const src = attr(html, "img", "src") ?? (typeof b.attrs.url === "string" ? b.attrs.url : undefined) ?? (b.attrs.id ? media(String(b.attrs.id)) : undefined);
      const heading = b.inner.find((c) => c.name === "core/heading");
      const para = b.inner.find((c) => c.name === "core/paragraph");
      const buttons = buttonsOf(html);
      flushTo();
      out.push({ type: "hero", data: {
        image: src ?? "", video: "", stars: false, eyebrow: L(""), title: L(heading ? text(renderHtml(heading)) : ""), subtitle: L(para ? text(renderHtml(para)) : ""),
        primaryLabel: L(buttons[0] ? buttons[0].label.en : ""), primaryHref: buttons[0]?.href ?? "", secondaryLabel: L(buttons[1] ? buttons[1].label.en : ""), secondaryHref: buttons[1]?.href ?? "",
      } });
      // Anything else inside the cover follows it.
      for (const child of b.inner) if (child !== heading && child !== para && child.name !== "core/buttons") visit(child);
      return;
    }
    if (b.name === "core/columns" || b.name === "core/cover") { simplified.add(`${b.name.replace("core/", "")} inside columns`); for (const child of b.inner) visit(child); return; }
    if (b.name === "core/html") { rich += renderHtml(b); simplified.add("custom HTML is shown as formatted text"); return; }
    if (RICH.has(b.name)) { rich += renderHtml(b); return; }
    if (CONTAINERS.has(b.name)) {
      simplified.add(`${b.name.replace("core/", "")} layout`);
      if (b.name === "core/cover" || b.name === "core/media-text") {
        const src = attr(b.html, "img", "src") ?? (typeof b.attrs.url === "string" ? b.attrs.url : undefined) ?? (b.attrs.mediaId ? media(String(b.attrs.mediaId)) : undefined);
        if (src) { flushTo(); push({ type: "image", data: { image: src, caption: { en: "", fr: "" } } }); }
      }
      for (const child of b.inner) visit(child);
      return;
    }
    switch (b.name) {
      case "core/image": {
        const html = renderHtml(b);
        const src = attr(html, "img", "src") ?? (b.attrs.id ? media(String(b.attrs.id)) : undefined);
        if (!src) return;
        flushTo();
        const caption = text(inside(html, "figcaption") ?? "");
        push({ type: "image", data: { image: src, caption: { en: caption, fr: caption } } });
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
        flushTo();
        push({ type: "gallery", data: { title: { en: "", fr: "" }, subtitle: { en: "", fr: "" }, items } });
        return;
      }
      case "core/embed": case "core-embed/youtube": case "core-embed/vimeo": case "core-embed/twitter": {
        const url = typeof b.attrs.url === "string" ? b.attrs.url : text(inside(b.html, "div") ?? b.html);
        if (!/^https:\/\//.test(url)) { unsupported.add(b.name); return; }
        flushTo();
        const caption = text(inside(b.html, "figcaption") ?? "");
        push({ type: "embed", data: { url, title: { en: "", fr: "" }, caption: { en: caption, fr: caption } } });
        return;
      }
      case "core/video": {
        const src = attr(b.html, "video", "src");
        if (!src) return;
        flushTo();
        push({ type: "video", data: { src, poster: attr(b.html, "video", "poster") ?? "", title: { en: "", fr: "" }, caption: { en: "", fr: "" } } });
        return;
      }
      case "core/separator": case "core/spacer": {
        flushTo();
        push({ type: "spacer", data: { size: "md" } });
        return;
      }
      case "core/shortcode": {
        const { removed } = stripShortcodes(b.html);
        for (const r of removed) simplified.add(`shortcode [${r}] removed`);
        return;
      }
      default:
        if (b.name.startsWith("core-embed/")) { unsupported.add(b.name); return; }
        unsupported.add(b.name);
    }
  };

  for (const b of parseBlocks(content)) visit(b);
  flush();
  // Shortcodes inside text cannot run here: removed from the rich text and reported.
  const clean = (list: ConvertedBlock[]) => {
    for (const blk of list) {
      if (typeof blk.data.html === "string") {
        const r = stripShortcodes(blk.data.html);
        blk.data.html = r.html;
        for (const x of r.removed) simplified.add(`shortcode [${x}] removed`);
      }
      if (blk.type === "columns") for (const c of blk.data.columns as { blocks: ConvertedBlock[] }[]) clean(c.blocks);
    }
  };
  clean(out);
  return { blocks: out.filter((b) => b.type !== "richtext" || String(b.data.html).replace(/<[^>]+>/g, "").trim() || /<img\b/i.test(String(b.data.html))), unsupported: [...unsupported], simplified: [...simplified] };
}
