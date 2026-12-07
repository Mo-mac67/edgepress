import { describe, expect, it } from "vitest";
import { blockStyleCss, cleanStyle, effectiveStyle, setDeviceStyle } from "@edgepress/core/block-style";
import { BLOCKS } from "@edgepress/core/types";

describe("4.0 per-device controls", () => {
  it("picture height: per device, only known values, scoped to the block's pictures and the hero", () => {
    expect(cleanStyle({ mediaHeight: "giant", mobile: { mediaHeight: "s" }, tablet: { mediaHeight: "<x>" } })).toEqual({ mobile: { mediaHeight: "s" } });
    let s = setDeviceStyle(undefined, "desktop", "mediaHeight", "l");
    s = setDeviceStyle(s, "mobile", "mediaHeight", "s");
    expect(effectiveStyle(s, "desktop").mediaHeight).toBe("l");
    expect(effectiveStyle(s, "tablet").mediaHeight).toBe("l");
    expect(effectiveStyle(s, "mobile").mediaHeight).toBe("s");
    const css = blockStyleCss({ id: "h1", style: s });
    expect(css).toContain('[data-ep-s="h1"] [data-ep-media]{aspect-ratio:auto!important;height:30rem}');
    expect(css).toContain('[data-ep-s="h1"] [data-ep-hero]{min-height:80svh!important}');
    expect(css).toMatch(/@media \(max-width:767\.98px\)\{[^}]*\[data-ep-media\]\{aspect-ratio:auto!important;height:12rem\}/);
  });

  it("image + text can put the text first on narrow screens", () => {
    expect(BLOCKS.imageText.fields.some((f) => f.key === "textFirst" && f.type === "toggle")).toBe(true);
  });

  it("the contact form has a short version for new blocks; older forms keep the detailed one", () => {
    expect(BLOCKS.contactForm.defaults().fields).toBe("short");
    expect(BLOCKS.contactForm.fields.find((f) => f.key === "fields")?.options?.map((o) => o.value)).toEqual(["short", "full"]);
  });
});
