import { describe, expect, it } from "vitest";
import { safeHtml } from "@/lib/safe-html";
import { signTrustedHtml, trustedHtml } from "@/lib/trusted-html";

process.env.ADMIN_SECRET = "unit-test-secret-0123456789abcdefghijklmnop";
const XSS = [
  "<script>alert(1)</script>", "<img src=x onerror=alert(1)>", '<a href="javascript:alert(1)">x</a>', '<a href="jav&#x61;script:alert(1)">x</a>',
  '<a href="java\tscript:alert(1)">x</a>', "<svg onload=alert(1)>", "<<script>alert(1)//<</script>", '<iframe src="https://evil.test/x"></iframe>',
  '<iframe srcdoc="<script>alert(1)</script>"></iframe>', '<form action="https://evil.test"><input name=pw></form>', '<meta http-equiv="refresh" content="0;url=https://evil.test">',
  '<p style="background:url(javascript:alert(1))">x</p>', '<p style="position:fixed;inset:0;z-index:9999">x</p>', "<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>",
  '<object data="x.swf"></object>', '<embed src="x">', '<base href="https://evil.test/">', '<img src="data:image/svg+xml,<svg onload=alert(1)>">', '<video src=x onerror=alert(1)>',
  '<a href="https://ok.test" onclick="alert(1)">x</a>', "<template><img src=x onerror=alert(1)></template>", '<link rel="stylesheet" href="https://evil.test/x.css">',
];

describe("safeHtml", () => {
  it.each(XSS)("neutralises %s", (input) => {
    const out = safeHtml(input).toLowerCase();
    expect(out).not.toMatch(/<script|onerror|onload|onclick|javascript:|srcdoc|<form|<input|<meta|<object|<embed|<base|<link|data:|position|inset|<style|alert\(1\)<\/|evil\.test\/x"><\/iframe/);
  });
  it("drops the content of script/style instead of leaving it as text", () => {
    expect(safeHtml("<p>a</p><script>alert(1)</script><style>p{}</style>")).toBe("<p>a</p>");
  });
  it("keeps legitimate content: YouTube embeds, media, alignment, aria, new-tab links", () => {
    expect(safeHtml('<iframe src="https://www.youtube-nocookie.com/embed/abc123" allowfullscreen></iframe>')).toMatch(/<iframe src="https:\/\/www\.youtube-nocookie\.com\/embed\/abc123" allowfullscreen sandbox="[^"]+" loading="lazy"/);
    expect(safeHtml('<picture><source srcset="/a.webp"><img src="/a.png" alt="a"></picture>')).toBe('<picture><source srcset="/a.webp"><img src="/a.png" alt="a"></picture>');
    expect(safeHtml('<video src="/v.mp4" controls></video>')).toBe('<video src="/v.mp4" controls></video>');
    expect(safeHtml('<p style="text-align: center">c</p>')).toBe('<p style="text-align: center">c</p>');
    expect(safeHtml('<button aria-label="Close">x</button>')).toBe("x");
    expect(safeHtml('<a href="/x" aria-label="Go">go</a>')).toBe('<a href="/x" aria-label="Go">go</a>');
    expect(safeHtml('<a href="https://e.com" target="_blank">x</a>')).toBe('<a href="https://e.com" target="_blank" rel="noopener noreferrer nofollow">x</a>');
  });
  it("always returns balanced markup and blocks overlays and DOM clobbering", () => {
    expect(safeHtml("<div><div><p>x")).toBe("<div><div><p>x</p></div></div>");
    expect(safeHtml('<p>before</p><a href="https://e.com">click')).toBe('<p>before</p><a href="https://e.com">click</a>');
    expect(safeHtml('<div class="fixed inset-0 z-50 bg-white card">x</div>')).toBe('<div class="bg-white card">x</div>');
    expect(safeHtml('<img id="__NEXT_DATA__" src="/a.png">')).toBe('<img id="u-__NEXT_DATA__" src="/a.png">');
    expect(safeHtml('<a href="#top">t</a>')).toBe('<a href="#u-top">t</a>');
  });
});

describe("trustedHtml", () => {
  const snippet = '<script async src="https://www.googletagmanager.com/gtag/js?id=G-X"></script>';
  it("renders owner-signed code as written", () => {
    expect(trustedHtml("header", snippet, signTrustedHtml("header", snippet))).toBe(snippet);
  });
  it("sanitizes unsigned, mis-signed or edited code, and signatures are bound to the field", () => {
    expect(trustedHtml("header", snippet, undefined)).toBe("");
    expect(trustedHtml("header", snippet + "<img src=x onerror=1>", signTrustedHtml("header", snippet))).not.toContain("onerror");
    expect(trustedHtml("footer", snippet, signTrustedHtml("header", snippet))).toBe("");
  });
});
