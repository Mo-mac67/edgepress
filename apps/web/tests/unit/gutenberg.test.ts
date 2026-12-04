import { describe, expect, it } from "vitest";
import { autop, columnLayout, convertBlocks, parseBlocks, stripBlockComments, stripShortcodes } from "@edgepress/core/gutenberg";

const sample = `<!-- wp:heading -->
<h2>Welcome</h2>
<!-- /wp:heading -->

<!-- wp:paragraph -->
<p>Hello <strong>world</strong>.</p>
<!-- /wp:paragraph -->

<!-- wp:list -->
<ul><!-- wp:list-item -->
<li>One</li>
<!-- /wp:list-item --><!-- wp:list-item -->
<li>Two</li>
<!-- /wp:list-item --></ul>
<!-- /wp:list -->

<!-- wp:image {"id":12,"sizeSlug":"large"} -->
<figure class="wp-block-image size-large"><img src="https://old.example/wp-content/uploads/a.jpg" alt=""/><figcaption>Our shop</figcaption></figure>
<!-- /wp:image -->

<!-- wp:separator -->
<hr class="wp-block-separator"/>
<!-- /wp:separator -->

<!-- wp:embed {"url":"https://www.youtube.com/watch?v=abc","type":"video"} -->
<figure class="wp-block-embed"><div class="wp-block-embed__wrapper">
https://www.youtube.com/watch?v=abc
</div></figure>
<!-- /wp:embed -->

<!-- wp:columns --><div class="wp-block-columns"><!-- wp:column --><div class="wp-block-column"><!-- wp:paragraph --><p>Left</p><!-- /wp:paragraph --></div><!-- /wp:column --></div><!-- /wp:columns -->`;

describe("Gutenberg conversion", () => {
  it("parses nested blocks in document order", () => {
    const list = parseBlocks(sample).find((b) => b.name === "core/list")!;
    expect(list.inner).toHaveLength(2);
  });
  it("maps core blocks to native blocks, merging text", () => {
    const { blocks, unsupported, simplified } = convertBlocks(sample);
    expect(unsupported).toEqual([]);
    expect(blocks.map((b) => b.type)).toEqual(["richtext", "image", "spacer", "embed", "richtext"]);
    const html = blocks[0].data.html as string;
    expect(html).toContain("<h2>Welcome</h2>");
    expect(html).toMatch(/<ul>\s*<li>One<\/li>\s*<li>Two<\/li>\s*<\/ul>/);
    expect(blocks[1].data).toMatchObject({ image: "https://old.example/wp-content/uploads/a.jpg", caption: { en: "Our shop" } });
    expect(blocks[3].data.url).toBe("https://www.youtube.com/watch?v=abc");
    expect(blocks[4].data.html).toContain("<p>Left</p>"); // a single column is just its content
    expect(simplified).toEqual([]);
  });
  it("reports plugin blocks and removes shortcodes (3.8)", () => {
    const r = convertBlocks('<!-- wp:woocommerce/product-grid /--><!-- wp:paragraph --><p>Call us [contact-form-7 id="1"] or [highlight]today[/highlight]</p><!-- /wp:paragraph --><!-- wp:shortcode -->[gallery ids="1,2"]<!-- /wp:shortcode -->');
    expect(r.unsupported).toEqual(["woocommerce/product-grid"]);
    expect(r.simplified).toEqual(expect.arrayContaining(["shortcode [contact-form-7] removed", "shortcode [highlight] removed", "shortcode [gallery] removed"]));
    expect(r.blocks[0].data.html).toBe("<p>Call us  or today</p>");
    expect(stripShortcodes('[caption id="a"]<img src="/x.jpg"> Our team[/caption]').html).toBe('<img src="/x.jpg"> Our team');
  });
  it("turns columns, buttons and covers into native blocks (3.8)", () => {
    const wp = `<!-- wp:cover {"url":"https://old.example/hero.jpg","id":5} --><div class="wp-block-cover"><img class="wp-block-cover__image-background" src="https://old.example/hero.jpg"/><div class="wp-block-cover__inner-container"><!-- wp:heading --><h2>Fresh bread daily</h2><!-- /wp:heading --><!-- wp:paragraph --><p>Since 1984</p><!-- /wp:paragraph --><!-- wp:buttons --><div class="wp-block-buttons"><!-- wp:button --><div class="wp-block-button"><a class="wp-block-button__link" href="/menu">Our menu</a></div><!-- /wp:button --></div><!-- /wp:buttons --></div></div><!-- /wp:cover -->
<!-- wp:columns {"verticalAlignment":"center"} --><div class="wp-block-columns"><!-- wp:column {"width":"33.33%"} --><div class="wp-block-column"><!-- wp:image --><figure class="wp-block-image"><img src="https://old.example/a.jpg"/></figure><!-- /wp:image --></div><!-- /wp:column --><!-- wp:column {"width":"66.66%"} --><div class="wp-block-column"><!-- wp:paragraph --><p>Right side</p><!-- /wp:paragraph --><!-- wp:buttons {"layout":{"type":"flex","justifyContent":"center"}} --><div class="wp-block-buttons"><!-- wp:button {"className":"is-style-outline"} --><div class="wp-block-button is-style-outline"><a class="wp-block-button__link" href="https://shop.example" target="_blank" rel="noreferrer">Shop</a></div><!-- /wp:button --></div><!-- /wp:buttons --></div><!-- /wp:column --></div><!-- /wp:columns -->`;
    const { blocks, unsupported } = convertBlocks(wp);
    expect(unsupported).toEqual([]);
    expect(blocks.map((b) => b.type)).toEqual(["hero", "columns"]);
    expect(blocks[0].data).toMatchObject({ image: "https://old.example/hero.jpg", title: { en: "Fresh bread daily" }, subtitle: { en: "Since 1984" }, primaryLabel: { en: "Our menu" }, primaryHref: "/menu" });
    const cols = blocks[1].data as { layout: string; valign: string; columns: { blocks: { type: string; data: Record<string, unknown> }[] }[] };
    expect(cols.layout).toBe("1-2");
    expect(cols.valign).toBe("center");
    expect(cols.columns[0].blocks.map((b) => b.type)).toEqual(["image"]);
    expect(cols.columns[1].blocks.map((b) => b.type)).toEqual(["richtext", "buttons"]);
    expect(cols.columns[1].blocks[1].data).toMatchObject({ align: "center", items: [{ label: { en: "Shop" }, href: "https://shop.example", variant: "secondary", newTab: true }] });
  });
  it("picks the closest column layout", () => {
    expect(columnLayout(["25%", "75%"])).toBe("1-3");
    expect(columnLayout(["40%", undefined])).toBe("2-3");
    expect(columnLayout([undefined, "50%", undefined])).toBe("1-2-1");
    expect(columnLayout([undefined, undefined, undefined, undefined, undefined])).toBe("1-1-1-1");
  });
  it("turns classic content into paragraphs", () => {
    expect(autop("First line\nsecond\n\nNext")).toBe("<p>First line<br>\nsecond</p>\n<p>Next</p>");
    expect(stripBlockComments(sample)).not.toContain("wp:");
  });
});
