import { afterAll, describe, expect, it } from "vitest";
import { deflateRawSync } from "node:zlib";
import { rmSync } from "node:fs";
import { readZip, ZipError } from "@/lib/zip-read";
import { buildPageHtml, planTemplate, rewriteCss } from "@/lib/template-zip";
import { templateAssetKey, validTemplateAsset } from "@/lib/template-assets";

/** A minimal ZIP writer for tests (CRC left at 0: the reader relies on sizes, not checksums). */
function zip(entries: { name: string; data?: string | Uint8Array; deflate?: boolean; claimSize?: number; flags?: number }[]): Uint8Array {
  const enc = new TextEncoder();
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(enc.encode(e.name));
    const raw = Buffer.from(typeof e.data === "string" ? enc.encode(e.data) : e.data ?? new Uint8Array());
    const body = e.deflate ? deflateRawSync(raw) : raw;
    const size = e.claimSize ?? raw.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(e.flags ?? 0, 6); local.writeUInt16LE(e.deflate ? 8 : 0, 8);
    local.writeUInt32LE(body.length, 18); local.writeUInt32LE(size, 22); local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(e.flags ?? 0, 8); central.writeUInt16LE(e.deflate ? 8 : 0, 10);
    central.writeUInt32LE(body.length, 20); central.writeUInt32LE(size, 24); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, name, body);
    centrals.push(central, name);
    offset += local.length + name.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, end]));
}

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const WOFF2 = Uint8Array.from([0x77, 0x4f, 0x46, 0x32, 0, 1, 0, 0]);

describe("ZIP reader", () => {
  it("reads stored and deflated files and drops paths that leave the archive", async () => {
    const files = await readZip(zip([
      { name: "site/", data: "" },
      { name: "site/index.html", data: "<h1>Hi</h1>".repeat(50), deflate: true },
      { name: "site/img/a.png", data: PNG },
      { name: "../evil.txt", data: "x" },
      { name: "site/../../evil2.txt", data: "x" },
      { name: "C:/evil3.txt", data: "x" },
    ]));
    expect([...files.keys()].sort()).toEqual(["site/img/a.png", "site/index.html"]);
    expect(new TextDecoder().decode(files.get("site/index.html")!)).toBe("<h1>Hi</h1>".repeat(50));
  });

  it("refuses archives that lie about sizes, are encrypted or are not ZIPs", async () => {
    await expect(readZip(zip([{ name: "bomb.txt", data: "a".repeat(100_000), deflate: true, claimSize: 10 }]))).rejects.toThrow(ZipError);
    await expect(readZip(zip([{ name: "big.txt", data: "a", claimSize: 50 * 1024 * 1024 }]))).rejects.toThrow(/larger than/);
    await expect(readZip(zip([{ name: "secret.txt", data: "a", flags: 1 }]))).rejects.toThrow(/password/);
    await expect(readZip(new TextEncoder().encode("not a zip at all, just text"))).rejects.toThrow(/Not a ZIP/);
    await expect(readZip(zip([{ name: "a.txt", data: "a" }, { name: "b.txt", data: "b" }]), { maxEntries: 1, maxFileBytes: 1e6, maxTotalBytes: 1e6 })).rejects.toThrow(/entries/);
  });
});

describe("template import", () => {
  const template = zip([
    { name: "theme/index.html", data: `<!doctype html><html><head><title>Acme &amp; Co</title><link rel="stylesheet" href="css/site.css"><script src="js/app.js"></script><script src="https://cdn.example.com/x.js"></script></head>
<body><a href="about/">About</a> <a href="blog/post-1.html#top">Post</a> <a href="https://example.com/">Out</a> <a href="#local">Here</a>
<img src="img/logo.png" srcset="img/logo.png 1x, img/logo@2x.png 2x" alt=""><div style="background:url('img/logo.png')"></div><img src="img/missing.png"><img src="icons/star.svg"></body></html>`, deflate: true },
    { name: "theme/about/index.html", data: `<h1>About us</h1><a href="../index.html">Home</a><style>.x{background:url(../img/logo.png)}</style>` },
    { name: "theme/blog/post-1.html", data: `<html><head><title>First</title></head><body><p>hi</p></body></html>` },
    { name: "theme/css/site.css", data: `@import "base.css";\nbody{background:url("../img/logo.png") no-repeat}\n@font-face{font-family:A;src:url(../fonts/a.woff2?v=1) format("woff2")}` },
    { name: "theme/css/base.css", data: `h1{color:red}` },
    { name: "theme/img/logo.png", data: PNG },
    { name: "theme/img/logo@2x.png", data: PNG },
    { name: "theme/fonts/a.woff2", data: WOFF2 },
    { name: "theme/icons/star.svg", data: `<svg xmlns="http://www.w3.org/2000/svg"></svg>` },
    { name: "theme/js/app.js", data: "alert(1)" },
    { name: "theme/contact.php", data: "<?php mail(); ?>" },
    { name: "theme/.DS_Store", data: "x" },
    { name: "__MACOSX/theme/._index.html", data: "x" },
  ]);

  it("plans pages, files and what cannot be imported", async () => {
    const plan = await planTemplate(template, "acme-theme.zip");
    expect(plan.name).toBe("acme-theme");
    expect(plan.pages.map((p) => [p.path, p.slug, p.title])).toEqual([
      ["index.html", "home", "Acme & Co"],
      ["about/index.html", "about", "About us"],
      ["blog/post-1.html", "blog-post-1", "First"],
    ]);
    const kinds = plan.assets.map((a) => `${a.kind}:${a.path}`);
    expect(kinds).toEqual(expect.arrayContaining(["media:img/logo.png", "font:fonts/a.woff2", "svg:icons/star.svg", "style:css/base.css", "style:css/site.css"]));
    expect(kinds.indexOf("style:css/base.css")).toBeLessThan(kinds.indexOf("style:css/site.css")); // imported first
    expect(kinds.findIndex((k) => k.startsWith("style:"))).toBeGreaterThan(kinds.findIndex((k) => k.startsWith("media:")));
    expect(plan.skipped.map((s) => s.path).sort()).toEqual(["contact.php", "js/app.js"]);
    expect(plan.skipped.find((s) => s.path === "contact.php")!.reason).toMatch(/server code/);
  });

  it("rewrites links, files and stylesheets to their new homes", async () => {
    const plan = await planTemplate(template);
    const urls = new Map([
      ["img/logo.png", "/api/media/aaa.png"], ["img/logo@2x.png", "/api/media/bbb.png"], ["fonts/a.woff2", "/api/template-asset/f.woff2"],
      ["icons/star.svg", "/api/template-asset/s.svg"], ["css/base.css", "/api/template-asset/base.css"], ["css/site.css", "/api/template-asset/site.css"],
    ]);
    const notes: { path: string; reason: string }[] = [];
    const home = buildPageHtml(plan, plan.pages[0], urls, notes);
    expect(home).toContain('href="/api/template-asset/site.css"');
    expect(home).toContain('href="__EP_PAGE_1__"');
    expect(home).toContain('href="__EP_PAGE_2__#top"');
    expect(home).toContain('href="https://example.com/"');
    expect(home).toContain('href="#local"');
    expect(home).toContain('src="/api/media/aaa.png"');
    expect(home).toContain('srcset="/api/media/aaa.png 1x, /api/media/bbb.png 2x"');
    expect(home).toContain("url('/api/media/aaa.png')");
    expect(home).toContain('src="/api/template-asset/s.svg"');
    expect(home).not.toContain("js/app.js");
    expect(home).toContain("https://cdn.example.com/x.js"); // remote references are left alone
    expect(notes.map((n) => n.reason)).toEqual(expect.arrayContaining(["missing file img/missing.png", "1 script file(s) left out: scripts do not run in imported pages"]));

    const about = buildPageHtml(plan, plan.pages[1], urls, notes);
    expect(about).toMatch(/^<!doctype html>/); // a fragment becomes a document
    expect(about).toContain('href="__EP_PAGE_0__"');
    expect(about).toContain('url("/api/media/aaa.png")');

    const css = rewriteCss(`@import "base.css";\nbody{background:url("../img/logo.png")}\n@font-face{src:url(../fonts/a.woff2?v=1#x) format("woff2")}`, "css/site.css", urls, notes);
    expect(css).toContain('@import "/api/template-asset/base.css"');
    expect(css).toContain('url("/api/media/aaa.png")');
    expect(css).toContain('url("/api/template-asset/f.woff2#x")');
  });

  it("refuses a theme with no HTML pages (a WordPress PHP theme)", async () => {
    await expect(planTemplate(zip([{ name: "t/style.css", data: "x" }, { name: "t/index.php", data: "<?php" }]))).rejects.toThrow(/PHP/);
  });

  it("stores only real stylesheets, fonts and SVG", () => {
    expect(validTemplateAsset("woff2", WOFF2)).toBeNull();
    expect(validTemplateAsset("woff2", PNG)).toMatch(/WOFF2/);
    expect(validTemplateAsset("svg", new TextEncoder().encode("<svg></svg>"))).toBeNull();
    expect(validTemplateAsset("svg", new TextEncoder().encode("<html></html>"))).toMatch(/SVG/);
    expect(validTemplateAsset("css", new Uint8Array([0xff, 0xfe, 0x00]))).toMatch(/text/);
    expect(validTemplateAsset("js", new TextEncoder().encode("x"))).toMatch(/Unsupported/);
    expect(templateAssetKey("0123456789abcdef0123456789abcdef.css")).toBe("tpl/0123456789abcdef0123456789abcdef.css");
    expect(templateAssetKey("../x.css")).toBeNull();
    expect(templateAssetKey("0123456789abcdef0123456789abcdef.html")).toBeNull();
  });
});

describe("template pages → storage", () => {
  const dir = `.tmp-tpl-${process.pid}`;
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  it("creates drafts with unique slugs and resolves links between them", async () => {
    process.env.EDGEPRESS_STORAGE = "fs";
    process.env.DATA_DIR = dir;
    const { importHtmlPages, getPages } = await import("@/lib/cms-store");
    const before = (await getPages()).length;
    const created = await importHtmlPages([
      { title: "Home", slug: "about", html: '<!doctype html><a href="__EP_PAGE_1__#x">b</a><a href="__EP_PAGE_9__">gone</a>' },
      { title: "B", slug: "b", html: '<!doctype html><a href="__EP_PAGE_0__">a</a>' },
    ], (slug) => `/en/${slug}`);
    const pages = await getPages();
    expect(pages).toHaveLength(before + 2);
    const a = pages.find((p) => p.id === created[0].id)!;
    expect(a.status).toBe("draft");
    expect(a.mode).toBe("html");
    expect(a.hideChrome).toBe(true);
    expect(a.rawHtml).toContain('href="/en/b#x"');
    expect(a.rawHtml).toContain('href="#"');
    expect(pages.find((p) => p.id === created[1].id)!.rawHtml).toContain(`href="/en/${a.slug}"`);
  });
});

describe("template ZIP 3.8", () => {
  const dir = `.tmp-tpl38-${process.pid}`;
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("names Persian files in Latin, reads descriptions, marks the home page and its forms", async () => {
    const plan = await planTemplate(zip([
      { name: "site/index.html", data: '<html><head><title>Home</title><meta name="description" content="Fresh &amp; local"></head><body><form action="send.php" onsubmit="go()"><label for="n">Your name</label><input id="n" name="full-name" required><input type="email" name="email" placeholder="Email"><input type="radio" name="contact" value="Phone"><input type="radio" name="contact" value="Email"><select name="topic"><option>Sales</option><option>Help</option></select><textarea name="msg"></textarea><input type="hidden" name="t" value="1"><button>Send it</button></form><form><input type="password" name="pw"></form></body></html>' },
      { name: "site/درباره-ما.html", data: "<html><title>About</title></html>" },
      { name: "site/۲۰۲۴.html", data: "<html><title>Year</title></html>" },
    ]));
    const home = plan.pages.find((p) => p.path === "index.html")!;
    expect(home).toMatchObject({ home: true, description: "Fresh & local" });
    expect(plan.pages.map((p) => p.slug)).toEqual(expect.arrayContaining(["drbarh-ma", "2024"]));
    expect(home.forms).toHaveLength(2);
    expect(home.forms![0]).toEqual({ name: "", submitLabel: "Send it", fields: [
      { key: "full_name", label: "Your name", type: "text", required: true },
      { key: "email", label: "Email", type: "email", placeholder: "Email" },
      { key: "contact", label: "contact", type: "select", options: ["Phone", "Email"] },
      { key: "topic", label: "topic", type: "select", options: ["Sales", "Help"] },
      { key: "msg", label: "msg", type: "textarea" },
    ] });
    expect(home.forms![1].fields).toEqual([]); // a password form is never rebuilt
    const notes: { path: string; reason: string }[] = [];
    const html = buildPageHtml(plan, home, new Map(), notes);
    expect(html).toContain(`<form action="__EP_FORM_${plan.pages.indexOf(home)}_0__" method="post">`);
    expect(html).not.toContain("send.php");
    expect(html).not.toContain("onsubmit");
    expect(html).toContain('<form action="#">');
    expect(notes.some((n) => /sign-in or payment form/.test(n.reason))).toBe(true);
    expect(notes.some((n) => /__EP_FORM/.test(n.reason))).toBe(false);
  });

  it("puts the template's home into the live home page's working copy", async () => {
    process.env.EDGEPRESS_STORAGE = "fs";
    process.env.DATA_DIR = dir;
    const { importHtmlPages, getPages, savePage } = await import("@/lib/cms-store");
    const pages = await getPages();
    const home = pages.find((p) => p.slug === "")!;
    await savePage({ ...home, status: "published", rawHtml: undefined, mode: "blocks" });
    const created = await importHtmlPages([
      { title: "Accueil", slug: "home", html: '<!doctype html><a href="__EP_PAGE_1__">b</a><form action="/api/forms/x?back=1"></form>', home: true, description: "Bienvenue", forms: true },
      { title: "B", slug: "b", html: "<!doctype html><p>b</p>" },
    ], (slug) => `/fr${slug ? `/${slug}` : ""}`, "fr");
    const after = (await getPages()).find((p) => p.id === home.id)!;
    expect(created[0].id).toBe(home.id);
    expect(after.mode).toBe("blocks"); // live page unchanged
    expect(after.staged).toMatchObject({ mode: "html", htmlForms: true, hideChrome: true, description: { fr: "Bienvenue" } });
    expect(after.staged!.rawHtml).toContain('href="/fr/b"');
  });
});
