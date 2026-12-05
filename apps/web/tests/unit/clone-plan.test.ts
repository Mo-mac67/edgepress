import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { DEFAULT_THEME } from "@edgepress/core/types";
import { cleanBlocks } from "@edgepress/core/block-clean";
import { planClone, slugForPath, commonPart, designFrom } from "@/lib/clone/plan";
import { mapSection } from "@/lib/clone/map";
import { richFromSection, rewriteUrls } from "@/lib/clone/html";
import { verifyPage } from "@/lib/clone/verify";
import type { Capture, ClonePackage } from "@/lib/clone/types";

const dir = "tests/fixtures/clone-capture";
const home = JSON.parse(readFileSync(`${dir}/pages/1.json`, "utf8")) as Capture;
const about = JSON.parse(readFileSync(`${dir}/pages/2.json`, "utf8")) as Capture;
const pkg: ClonePackage = {
  source: "http://localhost:8765", startUrl: "http://localhost:8765/", createdAt: "", login: false, assets: new Map(), skipped: [],
  pages: [
    { n: 1, url: "http://localhost:8765/", path: "/", title: home.meta.title, capture: home, shots: {} },
    { n: 2, url: "http://localhost:8765/about.html", path: "/about.html", title: about.meta.title, capture: about, shots: {} },
  ],
};

describe("clone: design", () => {
  it("reads colours, type and shape from the captured page", () => {
    const { theme, fonts } = designFrom(home, DEFAULT_THEME);
    expect(theme.colors.accent).toBe("#d9822b");
    expect(theme.colors.brand).toBe("#241a10");
    expect(theme.colors.bg).toBe("#fffaf3");
    expect(theme.radius).toBe("round");
    expect(theme.tokens).toMatchObject({ container: "narrow", buttonCase: "normal", headingWeight: "700", baseSize: "17" });
    expect(fonts).toEqual([{ slot: "body", family: "Bakery Sans", url: "http://localhost:8765/fonts/bakery.woff2" }]);
  });
});

describe("clone: sections to blocks", () => {
  const plan = planClone(pkg, { locale: "en", mode: "smart", base: DEFAULT_THEME, existingSlugs: ["about"] });
  const page = plan.pages[0];

  it("rebuilds the home page with native blocks and the exact text", () => {
    expect(page.home).toBe(true);
    expect(page.slug).toBe("");
    expect(page.blocks.map((b) => b.type)).toEqual(["hero", "gallery", "stats", "faq", "form"]);
    expect(page.blocks[0].data).toMatchObject({ title: { en: "Fresh bread, every morning" }, subtitle: { en: "Baked by hand in Toronto since 1984." }, image: "http://localhost:8765/img/hero.png", primaryLabel: { en: "See the menu" } });
    expect((page.blocks[2].data.items as { value: string; label: { en: string } }[]).map((i) => [i.value, i.label.en])).toEqual([["40", "years baking"], ["12k", "loaves a month"], ["4.9", "average rating"]]);
    expect(page.forms[0]).toMatchObject({ title: "Order a cake", submitLabel: "Send request", fields: [{ key: "name", type: "text", required: true }, { key: "email", type: "email", required: true }, { key: "message", type: "textarea" }] });
    expect(page.blocks[4].data.form).toBe("__EP_FORM_1-4__");
    // Every block passes the same checks as an editor save.
    expect(cleanBlocks(page.blocks).length).toBe(page.blocks.length);
  });

  it("finds every piece of text and every picture in the result", () => {
    const v = verifyPage(home, page);
    expect(v.missingImages).toEqual([]);
    expect(v.textCoverage).toBeGreaterThanOrEqual(0.9);
  });

  it("gives other pages unique slugs, links them, and redirects old addresses", () => {
    const aboutPage = plan.pages[1];
    expect(aboutPage.slug).toBe("about-2"); // "about" is taken on this site
    expect(aboutPage.replaces).toBe(false);
    const replacing = planClone(pkg, { locale: "en", mode: "smart", base: DEFAULT_THEME, existingSlugs: ["about"], replaceExisting: true }).pages[1];
    expect([replacing.slug, replacing.replaces]).toEqual(["about", true]);
    expect(plan.redirects).toEqual([{ from: "/about.html", to: "/en/about-2" }]);
    expect(page.blocks[0].data.secondaryHref).toBe("about-2");
    expect(plan.nav.map((n) => [n.label.en, n.href])).toEqual([["Home", ""], ["About", "about-2"], ["Menu", "http://localhost:8765/menu.html"], ["Contact", "http://localhost:8765/contact.html"]]);
    expect(plan.nav[2].children?.map((c) => c.label.en)).toEqual(["Bread", "Cakes"]);
  });

  it("drafts the header and footer like the source", () => {
    expect(plan.brandName).toBe("Maple Bakery");
    expect(plan.chrome).toMatchObject({ logo: "http://localhost:8765/img/logo.svg", headerLayout: "inline", headerMode: "solid", headerCta: { label: { en: "Order now" } }, topBar: { enabled: true, contact: true }, footerStyle: "dark", phone: "+1 416 555 0100" });
    expect(plan.chrome.footerColumns?.map((c) => c.title.en)).toEqual(["Visit", "Company"]);
    expect(plan.chrome.social).toMatchObject({ instagram: "https://instagram.com/maplebakery", facebook: "https://facebook.com/maplebakery" });
    expect(plan.assets).toEqual(expect.arrayContaining(["http://localhost:8765/img/logo.svg", "http://localhost:8765/fonts/bakery.woff2", "http://localhost:8765/img/a.png"]));
    expect(plan.notes.join(" ")).toMatch(/tracking scripts/);
  });

  it("keeps everything exactly in exact mode, with the page's shared CSS", () => {
    const exact = planClone(pkg, { locale: "fa", mode: "exact", base: DEFAULT_THEME, existingSlugs: [] }).pages[0];
    expect(exact.blocks.every((b) => b.type === "section")).toBe(true);
    expect(String(exact.blocks[0].data.css)).toContain("@font-face");
    expect(String(exact.blocks[1].data.css)).not.toContain("@font-face");
    expect(String(exact.blocks[1].data.css)).toContain("--accent");
  });
});

describe("clone: helpers", () => {
  it("turns source paths into slugs", () => {
    expect(slugForPath("/")).toBe("");
    expect(slugForPath("/about.html")).toBe("about");
    expect(slugForPath("/services/web-design/")).toBe("services/web-design");
    expect(slugForPath("/blog/index.php?x=1")).toBe("blog");
    expect(slugForPath("/%D8%AF%D8%B1%D8%A8%D8%A7%D8%B1%D9%87")).toBe("drbarh");
  });
  it("finds the brand in page titles", () => {
    expect(commonPart(["Home · Maple Bakery", "About · Maple Bakery"])).toBe("Maple Bakery");
    expect(commonPart(["Maple Bakery | Fresh bread"])).toBe("Fresh bread");
  });
  it("keeps text order and drops wrappers", () => {
    expect(richFromSection('<section class="x"><div class="wrap"><h2>Title</h2><div>Loose text</div><p>One <b>bold</b></p><ul><li>A</li></ul><button>Hi</button><script>x()</script></div></section>')).toBe("<h2>Title</h2><p>Loose text</p><p>One <strong>bold</strong></p><ul><li>A</li></ul>");
    expect(rewriteUrls('<img src="https://a.co/x.png?a=1&amp;b=2">', new Map([["https://a.co/x.png?a=1&b=2", "/api/media/1.png"]]))).toBe('<img src="/api/media/1.png">');
  });
  it("never rebuilds a sign-in form", () => {
    const s = { ...home.sections[4], form: { sensitive: true, fields: [{ name: "pw", label: "Password", type: "password", required: true, placeholder: "" }], submit: "Log in" } };
    const m = mapSection(s, { locale: "en", first: false, mode: "smart", formKey: "x" });
    expect(m.forms).toEqual([]);
    expect(m.blocks[0].type).toBe("section");
    expect(m.notes[0]).toMatch(/never recreates/);
  });
});
