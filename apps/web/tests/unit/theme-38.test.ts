import { describe, expect, it } from "vitest";
import { DEFAULT_THEME, safeThemeFont, themeCss, themeTokensCss } from "@edgepress/core/types";
import { looksLikeSvg, mediaAccess, mediaExtension, mediaType } from "@/lib/media-security";
import { sanitizeSvg } from "@/lib/safe-html";

const enc = (s: string) => new TextEncoder().encode(s);

describe("theme fonts and tokens (3.8)", () => {
  it("puts Vazirmatn first for Persian letters and keeps the pair for Latin", () => {
    const css = themeCss(DEFAULT_THEME);
    expect(css).toMatch(/--font-sans:"Vazirmatn",var\(--font-/);
    expect(css).toMatch(/--font-display:"Vazirmatn",var\(--font-/);
  });

  it("loads uploaded fonts with a safe name and file only", () => {
    const css = themeCss({ ...DEFAULT_THEME, customFonts: { display: { family: "Brand Serif", url: "/api/media/ab12.woff2" }, body: { family: "x\";}body{color:red", url: "/api/media/cd.woff2" } } });
    expect(css).toContain('@font-face{font-family:"Brand Serif";src:url("/api/media/ab12.woff2") format("woff2");font-display:swap;font-weight:100 900}');
    expect(css).toContain('--font-display:"Vazirmatn","Brand Serif",');
    expect(css).not.toContain("color:red");
    expect(safeThemeFont({ family: "Ok", url: "javascript:alert(1).woff2" })).toBeUndefined();
    expect(safeThemeFont({ family: "Ok", url: "https://fonts.example/a.ttf" })).toEqual({ family: "Ok", url: "https://fonts.example/a.ttf" });
  });

  it("writes only the tokens that differ, and ignores unknown values", () => {
    expect(themeTokensCss(undefined)).toBe("");
    const css = themeTokensCss({ container: "wide", shadow: "none", buttonCase: "normal", headingWeight: "600", baseSize: "18" });
    expect(css).toContain(".container-page{max-width:88rem}");
    expect(css).toContain(".card{box-shadow:none}");
    expect(css).toContain("text-transform:none");
    expect(css).toContain("font-weight:600");
    expect(css).toContain("html{font-size:112.5%}");
    expect(themeTokensCss({ headingWeight: "9;}body{" as never, baseSize: "99" as never })).toBe("");
  });
});

describe("fonts and SVG in the media library (3.8)", () => {
  it("recognises web fonts by their first bytes", () => {
    expect(mediaType(enc("wOF2\x00\x01\x00\x00rest"))).toBe("font/woff2");
    expect(mediaType(enc("wOFF\x00\x01\x00\x00rest"))).toBe("font/woff");
    expect(mediaType(enc("OTTO\x00\x01"))).toBe("font/otf");
    expect(mediaType(new Uint8Array([0, 1, 0, 0, 0, 12]))).toBe("font/ttf");
    expect(mediaExtension("font/woff2")).toBe("woff2");
    expect(mediaAccess(["abc.woff2"])).toBe("public");
    expect(mediaAccess(["abc.svg"])).toBe("public");
  });

  it("stores SVG only after cleaning, and the clean file is recognised when served", () => {
    const raw = `﻿<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x "y">]><!-- logo --><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" onload="alert(1)"><script>alert(1)</script><style>@import url(https://evil.example)</style><a href="javascript:alert(1)"><circle cx="12" cy="12" r="10" fill="#123456"/></a><image href="https://evil.example/x.png"/><path d="M0 0L24 24"/></svg>`;
    expect(looksLikeSvg(enc(raw))).toBe(true);
    const clean = sanitizeSvg(raw);
    expect(clean.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">')).toBe(true);
    expect(clean).toContain('<path d="M0 0L24 24"></path>');
    expect(clean).not.toMatch(/script|onload|@import|evil|javascript|<image|<a\b|ENTITY/);
    expect(mediaType(enc(clean))).toBe("image/svg+xml");
    expect(mediaExtension("image/svg+xml")).toBe("svg");
    expect(sanitizeSvg("<svg><script>alert(1)</script></svg>")).toBe("");
    expect(looksLikeSvg(enc("<html><svg></svg></html>"))).toBe(false);
  });
});
