import { describe, expect, it } from "vitest";
import { autop, convertBlocks, parseBlocks, stripBlockComments } from "@edgepress/core/gutenberg";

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
    expect(simplified).toContain("columns layout");
  });
  it("reports plugin blocks and shortcodes", () => {
    const r = convertBlocks('<!-- wp:woocommerce/product-grid /--><!-- wp:paragraph --><p>[contact-form-7 id="1"]</p><!-- /wp:paragraph -->');
    expect(r.unsupported).toEqual(expect.arrayContaining(["woocommerce/product-grid", "shortcode [contact-form-7]"]));
  });
  it("turns classic content into paragraphs", () => {
    expect(autop("First line\nsecond\n\nNext")).toBe("<p>First line<br>\nsecond</p>\n<p>Next</p>");
    expect(stripBlockComments(sample)).not.toContain("wp:");
  });
});
