import { describe, expect, it } from "vitest";
import { blockStyleCss, cleanStyle } from "@edgepress/core/block-style";
import { scopeCss } from "@edgepress/core/css-scope";
import { cleanBlocks } from "@edgepress/core/block-clean";
import { COLUMN_LAYOUTS, NESTABLE, normalizeTree } from "@edgepress/core/block-tree";
import { BLOCKS, BLOCK_ORDER } from "@edgepress/core/types";
import { MOCKUP_TYPES, mockupBlocks } from "@edgepress/core/mockup";
import { safeHtml } from "@/lib/safe-html";
import { socialUrl } from "@/lib/social-url";

const SCOPE = '[data-ep-sec="a1"]';

describe("block styles 3.8", () => {
  it("keeps only known values", () => {
    const s = cleanStyle({ bgImage: "javascript:alert(1)", overlay: "dark", overlayOpacity: 55, gradFrom: "#112233", gradTo: "red", radius: "xl", shadow: "huge", headingSize: "xxl", mobile: { minHeight: "screen", textSize: "giant" } });
    expect(s).toEqual({ overlay: "dark", overlayOpacity: 60, radius: "xl", headingSize: "xxl", gradFrom: "#112233", mobile: { minHeight: "screen" } });
    expect(cleanStyle({ bgImage: 'https://x.co/a.jpg") ; background:red' })).toBeUndefined();
    expect(cleanStyle({ bgImage: "/api/media/hero.webp" })).toEqual({ bgImage: "/api/media/hero.webp" });
  });

  it("layers a wash over a picture and switches to light text", () => {
    const css = blockStyleCss({ id: "b1", style: { bgImage: "/api/media/hero.webp", overlay: "dark", overlayOpacity: 60 } });
    expect(css).toContain('background-image:linear-gradient(rgba(0,0,0,0.6),rgba(0,0,0,0.6)),url("/api/media/hero.webp")');
    expect(css).toContain("--color-surface:transparent");
    expect(css).toContain("--color-ink:#ffffff");
  });

  it("draws gradients, frames, alignment and type per device", () => {
    const css = blockStyleCss({ id: "b2", style: { gradFrom: "#ffffff", gradTo: "#eeeeee", gradAngle: 90, border: "thin", radius: "l", shadow: "m", vAlign: "center", uppercase: true, minHeight: "m", mobile: { headingSize: "s" } } });
    expect(css).toContain("linear-gradient(90deg,#ffffff,#eeeeee)");
    expect(css).not.toContain("--color-ink:#ffffff"); // light gradient keeps dark text
    expect(css).toContain("border:1px solid var(--color-line)");
    expect(css).toContain("border-radius:1.25rem;overflow:hidden");
    expect(css).toContain("justify-content:center");
    expect(css).toContain("text-transform:uppercase");
    expect(css).toContain("min-height:28rem");
    expect(css).toMatch(/@media \(max-width:767\.98px\)\{[^}]*font-size:1\.5rem/);
  });
});

describe("scoped CSS for exact sections", () => {
  it("prefixes every selector and maps the document to the section", () => {
    const out = scopeCss("body{margin:0} :root{--x:1} .a, h2 > span{color:red} html .b{padding:1px} #hero{top:0}", SCOPE, "a1");
    expect(out).toBe(`${SCOPE}{margin:0}${SCOPE}{--x:1}${SCOPE} .a,${SCOPE} h2 > span{color:red}${SCOPE} .b{padding:1px}${SCOPE} #u-hero{top:0}`);
  });

  it("scopes media queries and renames keyframes", () => {
    const out = scopeCss("@media (max-width:600px){.a{display:none}} @keyframes spin{from{transform:rotate(0)}to{transform:rotate(360deg)}} .s{animation:spin 2s linear infinite}", SCOPE, "a1");
    expect(out).toContain(`@media (max-width:600px){${SCOPE} .a{display:none}}`);
    expect(out).toContain("@keyframes a1-spin{from{transform:rotate(0)}to{transform:rotate(360deg)}}");
    expect(out).toContain(`${SCOPE} .s{animation:a1-spin 2s linear infinite}`);
  });

  it("removes imports, scripts in urls, bindings and </style> escapes", () => {
    const out = scopeCss(`@import url(https://evil.example/x.css); .a{background:url(javascript:alert(1))} .b{behavior:url(x.htc)} .c{width:expression(alert(1))} .d{background:url("https://cdn.example/a.png")} .e{content:"</style><script>alert(1)</script>"} .f{background:url(data:image/png;base64,AAAA)}`, SCOPE);
    expect(out).not.toMatch(/@import|javascript|behavior|expression|<\/style|<script/i);
    expect(out).not.toContain(".a{"); // a declaration with a script URL is dropped, and the empty rule with it
    expect(out).not.toContain(".b{");
    expect(scopeCss(".g{background:url(https://ok.example/a.png),url(ftp://x/y)}", SCOPE)).toBe(`${SCOPE} .g{background:url("https://ok.example/a.png"),none}`);
    expect(out).toContain('url("https://cdn.example/a.png")');
    expect(out).toContain('url("data:image/png;base64,AAAA")');
  });

  it("keeps font faces with safe sources and drops broken rules", () => {
    const out = scopeCss("@font-face{font-family:Brand;src:url(/api/media/brand.woff2) format('woff2')} @page{margin:0} .x{color:red", SCOPE);
    expect(out).toContain('@font-face{font-family:Brand;src:url("/api/media/brand.woff2") format(\'woff2\')}');
    expect(out).not.toContain("@page");
  });
});

describe("section HTML", () => {
  it("keeps inline SVG drawings but not scripts or foreign content", () => {
    const html = `<div class="absolute"><svg viewBox="0 0 10 10" onload="alert(1)"><defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient></defs><path d="M0 0h10" fill="url(#g)"/><script>alert(1)</script><foreignObject><iframe src="https://evil.example"></iframe></foreignObject><use href="https://evil.example/x.svg#a"/><use href="#g"/></svg><p>Text</p></div>`;
    const out = safeHtml(html, { svg: true, contained: true });
    expect(out).toContain('<svg viewBox="0 0 10 10" focusable="false">');
    expect(out).toContain('<linearGradient id="u-g"><stop offset="0" stop-color="#fff"></stop></linearGradient>');
    expect(out).toContain('<path d="M0 0h10" fill="url(#u-g)"></path>');
    expect(out).toContain('<use href="#u-g"></use>');
    expect(out).not.toMatch(/onload|script|foreignObject|iframe|evil/i);
    expect(out).toContain('<div class="absolute">'); // contained: layout classes stay
    expect(out).toContain("<p>Text</p>");
  });

  it("drops SVG and overlay classes in ordinary rich text", () => {
    expect(safeHtml('<div class="fixed inset-0">x</div><svg><path d="M0"/></svg>')).toBe("<div>x</div>");
  });

  it("does not get stuck on void elements inside SVG", () => {
    expect(safeHtml("<svg><br><rect width=\"1\"/></svg><p>after</p>", { svg: true })).toBe('<svg focusable="false"><rect width="1"></rect></svg><p>after</p>');
  });
});

describe("new blocks and layouts", () => {
  it("registers every new block everywhere", () => {
    for (const t of ["buttons", "pricing", "team", "logos", "tabs", "iconList", "social", "map", "form", "section"] as const) {
      expect(BLOCKS[t]).toBeTruthy();
      expect(BLOCK_ORDER).toContain(t);
      expect(NESTABLE.has(t)).toBe(true);
      const b = cleanBlocks([{ id: `x-${t}`, type: t, data: BLOCKS[t].defaults() }]);
      expect(b[0]?.type).toBe(t);
    }
  });

  it("accepts uneven column layouts and keeps the count consistent", () => {
    expect(COLUMN_LAYOUTS).toContain("1-2-1");
    const cols = (n: number) => Array.from({ length: n }, () => ({ blocks: [] }));
    const [ok] = normalizeTree([{ id: "c", type: "columns", data: { layout: "1-2-1", columns: cols(3) } }]);
    expect(ok.data.layout).toBe("1-2-1");
    const [fixed] = normalizeTree([{ id: "d", type: "columns", data: { layout: "1-2-1", columns: cols(2) } }]);
    expect(fixed.data.layout).toBe("1-1");
  });

  it("lets the mockup reader use the new blocks and layouts", () => {
    expect(MOCKUP_TYPES).toContain("pricing");
    const { blocks } = mockupBlocks({ sections: [
      { type: "pricing", data: { title: "Plans", plans: [{ name: "Basic", price: "$9", highlight: true }] } },
      { type: "columns", data: { layout: "1-3", columns: [{ blocks: [{ type: "buttons", data: { items: [{ label: "Go", href: "/x", variant: "dark" }] } }] }, { blocks: [] }] } },
      { type: "section", data: { html: "<p>x</p>" } },
    ] }, "fa");
    expect(blocks.map((b) => b.type)).toEqual(["pricing", "columns"]);
    expect((blocks[0].data.plans as { name: Record<string, string> }[])[0].name.fa).toBe("Basic");
    expect(blocks[1].data.layout).toBe("1-3");
  });
});

describe("social links", () => {
  it("builds safe links from what people type", () => {
    expect(socialUrl("instagram", "https://instagram.com/acme")).toBe("https://instagram.com/acme");
    expect(socialUrl("facebook", "http://facebook.com/acme")).toBe("https://facebook.com/acme");
    expect(socialUrl("email", "hello@acme.ca")).toBe("mailto:hello@acme.ca");
    expect(socialUrl("phone", "+1 (416) 555-0100")).toBe("tel:+14165550100");
    expect(socialUrl("whatsapp", "+98 912 000 0000")).toBe("https://wa.me/989120000000");
    expect(socialUrl("x", "javascript:alert(1)")).toBeNull();
    expect(socialUrl("website", 'https://a.co/"onmouseover=x')).toBeNull();
    expect(socialUrl("email", "not an email")).toBeNull();
  });
});
