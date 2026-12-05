import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * The parser is covered in wxr.test.ts; this covers what happens when the plan
 * meets storage — the parts that could quietly destroy someone's site during a
 * migration.
 */

const WXR = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:wp="http://wordpress.org/export/1.2/">
<channel>
  <wp:base_site_url>https://oldsite.com</wp:base_site_url>
  <item>
    <title>About us</title>
    <link>https://oldsite.com/about/</link>
    <content:encoded><![CDATA[<h2>Who we are</h2><img src="https://oldsite.com/wp-content/uploads/team.jpg">]]></content:encoded>
    <excerpt:encoded></excerpt:encoded>
    <wp:post_name>about</wp:post_name>
    <wp:status>publish</wp:status>
    <wp:post_type>page</wp:post_type>
  </item>
  <item>
    <title>First post</title>
    <link>https://oldsite.com/2023/05/first/</link>
    <content:encoded><![CDATA[<p>Hello</p>]]></content:encoded>
    <excerpt:encoded><![CDATA[teaser]]></excerpt:encoded>
    <wp:post_date>2023-05-15 10:00:00</wp:post_date>
    <wp:post_name>first</wp:post_name>
    <wp:status>publish</wp:status>
    <wp:post_type>post</wp:post_type>
    <category domain="category" nicename="news"><![CDATA[News]]></category>
  </item>
  <item>
    <title>Unfinished</title>
    <link>https://oldsite.com/?p=9</link>
    <content:encoded><![CDATA[wip]]></content:encoded>
    <excerpt:encoded></excerpt:encoded>
    <wp:post_name>unfinished</wp:post_name>
    <wp:status>draft</wp:status>
    <wp:post_type>post</wp:post_type>
  </item>
</channel></rss>`;

describe("WordPress import → storage", () => {
  const dir = `.tmp-wp-${process.pid}`;
  beforeEach(() => {
    process.env.EDGEPRESS_STORAGE = "fs";
    process.env.DATA_DIR = dir;
  });
  afterEach(async () => {
    const { rm } = await import("node:fs/promises");
    await rm(dir, { recursive: true, force: true });
  });

  it("creates pages and posts, preserving status, date and taxonomy", async () => {
    const { importWxrContent } = await import("@/lib/wp-import");
    const { getPages, getPosts } = await import("@/lib/cms-store");

    const summary = await importWxrContent(WXR, { replaceExisting: true, publish: true });
    // A fresh install already seeds an /about page, so this one is replaced.
    expect(summary.pages.created + summary.pages.replaced).toBe(1);
    expect(summary.posts.created).toBe(2);

    const about = (await getPages()).find((p) => p.slug === "about");
    expect(about?.status).toBe("published");
    // The original markup is kept verbatim — a migration that reflows the layout
    // isn't a migration.
    expect(about?.mode).toBe("html");
    expect(about?.rawHtml).toContain("<h2>Who we are</h2>");

    const posts = await getPosts();
    const first = posts.find((p) => p.slug === "first");
    expect(first?.status).toBe("published");
    expect(first?.date).toBe("2023-05-15T10:00:00.000Z");
    expect(first?.categories).toEqual(["news"]);

    // A WordPress draft must not go live just because it moved house.
    expect(posts.find((p) => p.slug === "unfinished")?.status).toBe("draft");
  });

  it("creates 301s for the old URLs", async () => {
    const { importWxrContent } = await import("@/lib/wp-import");
    const { getRedirects } = await import("@/lib/redirects-store");

    await importWxrContent(WXR);
    const redirects = await getRedirects();
    const dated = redirects.find((r) => r.from === "/2023/05/first");
    expect(dated?.to).toBe("/blog/first");
    expect(dated?.code).toBe(301);
  });

  it("never overwrites content that already exists", async () => {
    const { importWxrContent } = await import("@/lib/wp-import");
    const { getPages, savePage } = await import("@/lib/cms-store");

    // The real scenario: the owner has already written their own About page
    // (here, the seeded one) and then runs an import.
    const seeded = (await getPages()).find((p) => p.slug === "about")!;
    await savePage({ ...seeded, title: { ...seeded.title, en: "My own About" } } as never);

    const summary = await importWxrContent(WXR);
    expect(summary.pages.created).toBe(0);
    expect(summary.pages.skipped).toBe(1);
    // The owner has to be told, or they will think their About page arrived.
    expect(summary.collisions.pages).toContain("about");

    const about = (await getPages()).filter((p) => p.slug === "about");
    expect(about).toHaveLength(1);
    expect(about[0].title.en).toBe("My own About"); // their work survived
  });

  it("is safe to run twice", async () => {
    const { importWxrContent } = await import("@/lib/wp-import");
    const { getPages, getPosts } = await import("@/lib/cms-store");

    await importWxrContent(WXR);
    const afterFirst = { pages: (await getPages()).length, posts: (await getPosts()).length };
    const second = await importWxrContent(WXR);

    expect(second.pages.created).toBe(0);
    expect(second.posts.created).toBe(0);
    expect((await getPages()).length).toBe(afterFirst.pages);
    expect((await getPosts()).length).toBe(afterFirst.posts);
  });

  it("reports what it did not import instead of dropping it silently", async () => {
    const { inspectWxr } = await import("@/lib/wp-import");
    const withJunk = WXR.replace("</channel>", `
      <item><title>Menu</title><link>https://oldsite.com/m/</link>
        <wp:post_name>m</wp:post_name><wp:status>publish</wp:status>
        <wp:post_type>nav_menu_item</wp:post_type></item>
      </channel>`);
    const plan = inspectWxr(withJunk);
    expect(plan.skipped.reduce((n, s) => n + s.count, 0)).toBeGreaterThan(0);
  });

  it("rewrites old media URLs once a file has been re-hosted", async () => {
    const { importWxrContent, rewriteImportedMedia } = await import("@/lib/wp-import");
    const { getPages } = await import("@/lib/cms-store");

    await importWxrContent(WXR, { replaceExisting: true, publish: true });
    const changed = await rewriteImportedMedia({
      "https://oldsite.com/wp-content/uploads/team.jpg": "/api/media/wp-import/team.jpg",
    });
    expect(changed.pages).toBe(1);

    const about = (await getPages()).find((p) => p.slug === "about");
    // Left un-rewritten, the new site would hotlink the old one forever.
    expect(about?.rawHtml).not.toContain("oldsite.com");
    expect(about?.rawHtml).toContain("/api/media/wp-import/team.jpg");
  });

  it("imports as drafts by default and stages replacements of live pages for approval", async () => {
    const { importWxrContent } = await import("@/lib/wp-import");
    const { getPages, getPosts } = await import("@/lib/cms-store");
    await importWxrContent(WXR, { replaceExisting: true });
    expect((await getPosts()).find((p) => p.slug === "first")?.status).toBe("draft");
    const about = (await getPages()).find((p) => p.slug === "about")!;
    expect(about.status).toBe("published"); // the live page stays online
    expect(about.review?.state).toBe("requested");
    expect(about.staged?.rawHtml).toContain("Who we are");
  });

  it("imports in resumable batches without duplicates", async () => {
    const { importWxrContent } = await import("@/lib/wp-import");
    const { getPosts } = await import("@/lib/cms-store");
    const first = await importWxrContent(WXR, { limit: 2 });
    expect(first.next).toBe(2);
    expect(first.redirects.created).toBe(0); // redirects come with the last batch
    const last = await importWxrContent(WXR, { offset: first.next!, limit: 2 });
    expect(last.next).toBeNull();
    expect(last.redirects.created).toBeGreaterThan(0);
    expect((await getPosts()).filter((p) => p.slug === "first")).toHaveLength(1);
  });

  it("converts block-editor pages, maps Yoast SEO, ACF custom types and writes a report", async () => {
    const { importWxrContent, REPORT_KEY } = await import("@/lib/wp-import");
    const { getPages } = await import("@/lib/cms-store");
    const { getEntries } = await import("@/lib/content-store");
    const { readJsonDoc } = await import("@/lib/storage");
    const meta = (k: string, v: string) => `<wp:postmeta><wp:meta_key>${k}</wp:meta_key><wp:meta_value><![CDATA[${v}]]></wp:meta_value></wp:postmeta>`;
    const xml = WXR.replace("</channel>", `
      <item><title>Services</title><link>https://oldsite.com/services/</link>
        <content:encoded><![CDATA[<!-- wp:heading --><h2>What we do</h2><!-- /wp:heading --><!-- wp:image {"id":5} --><figure class="wp-block-image"><img src="https://oldsite.com/a.jpg"/></figure><!-- /wp:image -->]]></content:encoded>
        <excerpt:encoded></excerpt:encoded><wp:post_name>services</wp:post_name><wp:status>publish</wp:status><wp:post_type>page</wp:post_type>
        ${meta("_yoast_wpseo_metadesc", "Plumbing in %%sitename%% Toronto")}${meta("_yoast_wpseo_focuskw", "plumber")}${meta("_yoast_wpseo_meta-robots-noindex", "1")}</item>
      <item><title>Shop page</title><link>https://oldsite.com/shop/</link>
        <content:encoded><![CDATA[<!-- wp:woocommerce/all-products /-->]]></content:encoded>
        <excerpt:encoded></excerpt:encoded><wp:post_name>shop</wp:post_name><wp:status>publish</wp:status><wp:post_type>page</wp:post_type></item>
      <item><title>Kitchen remodel</title><link>https://oldsite.com/portfolio/kitchen/</link>
        <content:encoded><![CDATA[<p>Before and after.</p>]]></content:encoded>
        <excerpt:encoded></excerpt:encoded><wp:post_name>kitchen</wp:post_name><wp:status>publish</wp:status><wp:post_type>portfolio</wp:post_type>
        ${meta("client", "Smith family")}${meta("_client", "field_5f1a2b3c")}</item>
      <item><title>Widget</title><link>https://oldsite.com/product/widget/</link>
        <content:encoded></content:encoded><excerpt:encoded></excerpt:encoded><wp:post_name>widget</wp:post_name><wp:status>publish</wp:status><wp:post_type>product</wp:post_type></item>
      </channel>`);
    const s = await importWxrContent(xml);
    const services = (await getPages()).find((p) => p.slug === "services")!;
    expect(services.mode).toBe("blocks");
    expect(services.blocks.map((b) => b.type)).toEqual(["richtext", "image"]);
    expect(services.status).toBe("draft");
    expect(services.description.en).toBe("Plumbing in Toronto");
    expect(services.seo).toMatchObject({ keywords: "plumber", noindex: true });
    expect((await getPages()).find((p) => p.slug === "shop")?.mode).toBe("html");
    expect(s.custom).toEqual({ types: 1, entries: 1 });
    expect((await getEntries("portfolio"))[0].data).toMatchObject({ title: "Kitchen remodel", client: "Smith family" });
    const report = await readJsonDoc<{ reason: string }[]>(REPORT_KEY, []);
    expect(report.some((l) => l.reason.includes("woocommerce/all-products"))).toBe(true);
    expect(report.some((l) => l.reason.includes("shop products"))).toBe(true);
  });

  it("rewriting with an empty map touches nothing", async () => {
    const { importWxrContent, rewriteImportedMedia } = await import("@/lib/wp-import");
    await importWxrContent(WXR);
    expect(await rewriteImportedMedia({})).toEqual({ pages: 0, posts: 0 });
  });
});
