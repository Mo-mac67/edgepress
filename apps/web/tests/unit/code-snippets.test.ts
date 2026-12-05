import { beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

beforeAll(() => {
  process.env.EDGEPRESS_STORAGE = "fs";
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "ep-code-"));
  process.env.ADMIN_SECRET = "unit-secret-not-for-production-1234567890";
});

import { splitHead } from "@/lib/snippet-head";
import { createCodeSnippet, getCodeSnippets, isTrusted, migrateAppearanceCode, siteSnippets, updateCodeSnippet, wrap } from "@/lib/code-snippets";
import { getTheme, saveTheme, getPages } from "@/lib/cms-store";
import { signTrustedHtml } from "@/lib/trusted-html";
import { writeJsonDoc } from "@/lib/storage";

describe("head snippets: meta and link tags go into <head>", () => {
  it("takes meta and link tags out, keeps the rest in order", () => {
    const { tags, rest } = splitHead('<meta name="google" content="x"><script>var a="<meta name=no>";</script>\n<link rel="preconnect" href="https://cdn.example.com" crossorigin><style>a{}</style><div>hi</div>');
    expect(tags).toEqual([
      { tag: "meta", props: { name: "google", content: "x" } },
      { tag: "link", props: { rel: "preconnect", href: "https://cdn.example.com", crossOrigin: "" } },
    ]);
    expect(rest).toBe('<script>var a="<meta name=no>";</script>\n<style>a{}</style><div>hi</div>');
  });
  it("maps attribute names to React props, drops handlers, decodes entities", () => {
    const { tags } = splitHead(`<meta http-equiv="x-ua" content='a &amp; b' onload="alert(1)"/><link rel=icon href=/i.png sizes=32x32>`);
    expect(tags).toEqual([
      { tag: "meta", props: { httpEquiv: "x-ua", content: "a & b" } },
      { tag: "link", props: { rel: "icon", href: "/i.png", sizes: "32x32" } },
    ]);
  });
  it("leaves a link without href or rel where it is", () => {
    expect(splitHead('<link rel="preload">').rest).toBe('<link rel="preload">');
  });
});

describe("code snippets", () => {
  it("wraps CSS and JavaScript in their tags, safely closed", () => {
    expect(wrap({ id: "c1", type: "css", code: "a{} </style><b>" })).toBe('<style data-ep-snippet="c1">a{} <\\/style><b></style>');
    expect(wrap({ id: "c1", type: "js", code: "x('</script>')" })).toBe(`<script data-ep-snippet="c1">x('<\\/script>')</script>`);
    expect(wrap({ id: "c1", type: "html", code: "<p>hi</p>" })).toBe("<p>hi</p>");
  });

  it("validates: a name, known options, chosen pages for a page scope", async () => {
    expect(await createCodeSnippet({ name: "" }, "super")).toHaveProperty("error");
    expect(await createCodeSnippet({ name: "x", type: "php" as never }, "super")).toHaveProperty("error");
    expect(await createCodeSnippet({ name: "x", scope: "pages", pages: [] }, "super")).toHaveProperty("error");
    expect(await createCodeSnippet({ name: "x", code: "a".repeat(100_001) }, "super")).toHaveProperty("error");
  });

  it("an owner's save is signed, so the code runs as written on the site", async () => {
    const s = await createCodeSnippet({ name: "Chat", type: "js", code: "window.chat=1", placement: "body-end", enabled: true }, "super");
    if ("error" in s) throw new Error(s.error);
    expect(isTrusted(s)).toBe(true);
    const { site } = await siteSnippets();
    expect(site.find((x) => x.id === s.id)?.html).toBe(`<script data-ep-snippet="${s.id}">window.chat=1</script>`);
  });

  it("code that was not saved on this site runs sanitized; switching it on does not sign it", async () => {
    const list = await getCodeSnippets();
    await writeJsonDoc("code-snippets.json", [...list, { id: "cforeign0001", name: "Foreign", type: "html", code: "<p>ok</p><script>steal()</script>", placement: "body-end", scope: "site", pages: [], enabled: false, sig: "bad", createdAt: "", updatedAt: "" }]);
    const on = await updateCodeSnippet("cforeign0001", { enabled: true }, "super");
    if ("error" in on) throw new Error(on.error);
    expect(isTrusted(on)).toBe(false);
    const html = (await siteSnippets()).site.find((x) => x.id === "cforeign0001")?.html ?? "";
    expect(html).toContain("<p>ok</p>");
    expect(html).not.toContain("<script");
    // Saving the code (the owner looked at it) signs it.
    const saved = await updateCodeSnippet("cforeign0001", { code: "<p>ok</p>" }, "super");
    if ("error" in saved) throw new Error(saved.error);
    expect(isTrusted(saved)).toBe(true);
  });

  it("scoped snippets carry the paths of their pages in every language", async () => {
    const about = (await getPages()).find((p) => p.slug === "about")!;
    const s = await createCodeSnippet({ name: "About pixel", code: "<i>p</i>", scope: "pages", pages: [about.id], enabled: true }, "super");
    if ("error" in s) throw new Error(s.error);
    const scoped = (await siteSnippets()).scoped.find((x) => x.id === s.id)!;
    expect(scoped.scope).toBe("pages");
    expect(scoped.paths).toEqual(expect.arrayContaining(["/en/about", "/fr/about"]));
    expect((await siteSnippets()).site.some((x) => x.id === s.id)).toBe(false);
  });

  it("switched-off snippets do not run", async () => {
    const s = await createCodeSnippet({ name: "Off", code: "<i>off</i>", enabled: false }, "super");
    if ("error" in s) throw new Error(s.error);
    const all = await siteSnippets();
    expect([...all.site, ...all.scoped].some((x) => x.id === s.id)).toBe(false);
  });

  it("Appearance's custom code becomes a snippet once, trusted only if it was signed", async () => {
    const theme = await getTheme();
    await saveTheme({ ...theme, customBodyHtml: "<script>legacy()</script>", customBodyHtmlSig: signTrustedHtml("body", "<script>legacy()</script>") });
    expect(await migrateAppearanceCode()).toBe(true);
    expect(await migrateAppearanceCode()).toBe(false);
    const moved = (await getCodeSnippets()).filter((s) => s.migratedFrom === "appearance");
    expect(moved).toHaveLength(1);
    expect(moved[0]).toMatchObject({ placement: "body-end", scope: "site", enabled: true, code: "<script>legacy()</script>" });
    expect(isTrusted(moved[0])).toBe(true);
    expect((await getTheme()).customBodyHtml).toBeUndefined();

    await saveTheme({ ...(await getTheme()), customBodyHtml: "<script>unsigned()</script>", customBodyHtmlSig: undefined });
    await migrateAppearanceCode();
    const unsigned = (await getCodeSnippets()).find((s) => s.code === "<script>unsigned()</script>")!;
    expect(isTrusted(unsigned)).toBe(false);
  });
});
