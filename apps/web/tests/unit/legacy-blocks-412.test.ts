// 4.1.2: sections of sites built before EdgePress (KingsPro construction + the "lux" cabinetry design) render
// with their original markup instead of disappearing, the lux design brings its own scoped stylesheet, and
// the design-previews media folder those sites link to is served.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BLOCKS, THEME_PRESETS, FONT_PAIRS, type Block, type BlockType } from "@/lib/cms-types";
import { LegacyBlock, LUX_BLOCKS, isLegacyBlock } from "@/components/blocks/LegacyBlocks";
import { luxBrand } from "@/components/lux/brand";
import { getDictionary } from "@/i18n/dictionaries";
import { seedSettings } from "@/lib/cms-seed";
import { mediaAccess } from "@/lib/media-security";

const LEGACY: BlockType[] = [
  "feature", "processFlow", "luxHero", "innerHero", "trustBand", "statement", "showcase", "splitBand", "materialBand",
  "leadBand", "projectRows", "processGrid", "materialStory", "pageEndCta", "b2bBand", "quotePage", "catalog", "exploreFeature",
];
const L = (en: string, fr = en) => ({ en, fr });

function render(block: Block, locale: "en" | "fr" = "en") {
  return renderToStaticMarkup(createElement(LegacyBlock, { block, locale, dict: getDictionary(locale), settings: seedSettings() }));
}

describe("4.1.2 legacy sections", () => {
  it("every legacy type is defined for the editor and dispatched to the legacy renderer", () => {
    for (const type of LEGACY) {
      expect(BLOCKS[type], type).toBeDefined();
      expect(isLegacyBlock(type), type).toBe(true);
    }
    expect(isLegacyBlock("hero")).toBe(false);
  });

  it("each renders its editor defaults (none disappears); lux ones are scoped and load /lux.css", () => {
    for (const type of LEGACY) {
      const html = render({ id: "b1", type, data: BLOCKS[type].defaults() });
      expect(html.length, type).toBeGreaterThan(40);
      if (LUX_BLOCKS.has(type)) {
        expect(html, type).toContain('class="ep-lux"');
        expect(html, type).toContain('href="/lux.css"');
      } else {
        expect(html, type).not.toContain("ep-lux");
      }
    }
  });

  it("renders saved content in the chosen language", () => {
    const block: Block = { id: "b2", type: "statement", data: { eyebrow: L("Studio", "Atelier"), title: L("Made to measure", "Sur mesure"), body: L("Hello", "Bonjour") } };
    expect(render(block, "en")).toContain("Made to measure");
    expect(render(block, "fr")).toContain("Sur mesure");
  });

  it("the catalogue skips hidden products", () => {
    const block: Block = { id: "b3", type: "catalog", data: { ...BLOCKS.catalog.defaults(), items: [
      { name: L("Shown product"), image: "/a.jpg", hidden: false },
      { name: L("Hidden product"), image: "/b.jpg", hidden: true },
    ] } };
    const html = render(block);
    expect(html).toContain("Shown product");
    expect(html).not.toContain("Hidden product");
  });

  it("the consultation page form shows the site's own phone, not a fixed number", () => {
    const html = render({ id: "b4", type: "quotePage", data: BLOCKS.quotePage.defaults() });
    expect(html).toContain("<form");
    expect(html).not.toMatch(/416|647|905/);
  });

  it("Forest Lux theme: palette, preset and font pair exist", () => {
    const lux = THEME_PRESETS.find((p) => p.id === "forest-lux");
    expect(lux?.colors.accent).toBe("#006039");
    expect(lux?.fontPair).toBe("lux");
    expect(FONT_PAIRS.lux.display).toContain("cormorant");
  });

  it("lux brand splits into a bold first word and a small rest", () => {
    expect(luxBrand("Acme Fine Cabinetry")).toEqual(["Acme", "Fine Cabinetry"]);
    expect(luxBrand("Acme")).toEqual(["Acme", ""]);
  });

  it("public/lux.css only styles inside .ep-lux (it cannot restyle other sites or the admin)", () => {
    const css = readFileSync("public/lux.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    // Strip @font-face and the at-rule wrappers, then every remaining selector list must be scoped.
    const body = css.replace(/@font-face\s*{[^}]*}/g, "").replace(/@(media|supports|layer|container)[^{]*{/g, "");
    const selectors = [...body.matchAll(/(^|})\s*([^{}@]+?)\s*{/g)].map((m) => m[2].trim()).filter((s) => s && !/^(from|to|\d+%)/.test(s));
    expect(selectors.length).toBeGreaterThan(100);
    for (const list of selectors) for (const sel of list.split(",")) expect(sel.trim(), sel).toMatch(/^\.ep-lux\b/);
  });
});

describe("4.1.2 media: design previews of older sites", () => {
  it("serves design-previews/<file> with a public extension, nothing deeper or executable", () => {
    expect(mediaAccess(["design-previews", "kitchen-01.svg"])).toBe("public");
    expect(mediaAccess(["design-previews", "kitchen-01.png"])).toBe("public");
    expect(mediaAccess(["design-previews", "a", "b.svg"])).not.toBe("public");
    expect(mediaAccess(["design-previews", "x.html"])).not.toBe("public");
    expect(mediaAccess(["other-folder", "x.svg"])).not.toBe("public");
  });
});
