/**
 * 4.0 code snippets placed in the head: their <meta> and <link> tags are taken out and rendered as React elements,
 * which React puts in the document's <head> (where site verification tags and preconnects must be). Everything
 * else (scripts, styles, other HTML) stays in the given order and runs at the very start of the page. Tags inside
 * script, style and noscript blocks are left alone.
 */
export type HeadTag = { tag: "meta" | "link"; props: Record<string, string> };

/** HTML attribute → React prop, for the attributes these tags may carry. */
const PROPS: Record<string, Record<string, string>> = {
  meta: { name: "name", content: "content", property: "property", charset: "charSet", "http-equiv": "httpEquiv", media: "media" },
  link: {
    rel: "rel", href: "href", as: "as", type: "type", sizes: "sizes", media: "media", crossorigin: "crossOrigin", integrity: "integrity",
    hreflang: "hrefLang", referrerpolicy: "referrerPolicy", title: "title", fetchpriority: "fetchPriority", color: "color",
  },
};
const ATTR = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const decode = (v: string) => v.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

export function splitHead(html: string): { tags: HeadTag[]; rest: string } {
  const tags: HeadTag[] = [];
  const parts = html.split(/(<(script|style|noscript)\b[\s\S]*?<\/\2\s*>)/i);
  let rest = "";
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (i % 3 === 2) continue; // the captured tag name
    if (i % 3 === 1) { rest += part; continue; } // a script, style or noscript block
    rest += part.replace(/<(meta|link)\b([^>]*)>/gi, (whole, name: string, attrs: string) => {
      const tag = name.toLowerCase() as "meta" | "link";
      const props: Record<string, string> = {};
      for (const m of attrs.replace(/\/\s*$/, "").matchAll(ATTR)) {
        const prop = PROPS[tag][m[1].toLowerCase()];
        if (prop) props[prop] = decode(m[2] ?? m[3] ?? m[4] ?? "");
      }
      // Event handlers and anything unknown are dropped with the tag; an empty tag is not worth keeping.
      if (!Object.keys(props).length) return "";
      if (tag === "link" && (!props.href || !props.rel)) return whole;
      tags.push({ tag, props });
      return "";
    });
  }
  return { tags, rest: rest.trim() };
}
