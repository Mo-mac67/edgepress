import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { rmSync } from "node:fs";
import { mockupBlocks, mockupHtml, mockupSystemPrompt, mockupTheme } from "@edgepress/core/mockup";
import { columnsOf } from "@edgepress/core/block-tree";
import { DEFAULT_THEME } from "@edgepress/core/types";

const vision = vi.hoisted(() => vi.fn());
vi.mock("@/lib/admin-auth", () => ({ getRole: async () => "super", getAdminUsername: async () => "super" }));
vi.mock("@/lib/ai/engine", async (orig) => ({ ...(await orig<object>()), visionComplete: (...a: unknown[]) => vision(...a) }));

// A recorded-style answer from a vision model, with the mistakes models make.
const ANSWER = {
  design: { brand: "#1F2A44", accent: "#ff6a00", bg: "#ffffff", ink: "#222222", fontPair: "elegant", radius: "round", headerStyle: "light" },
  menu: ["Home", "Services", "Contact"],
  sections: [
    { type: "hero", data: { eyebrow: "Since 1998", title: "Roofs that last", subtitle: "Family roofers in Toronto", primaryLabel: "Get a quote", primaryHref: "/contact", image: "https://stock.example/x.jpg" }, style: { background: "dark", spaceTop: "xl", evil: "1" } },
    { type: "columns", data: { layout: "1-2", columns: [{ blocks: [{ type: "richtext", data: { html: "<h3>Why us</h3><p>40 years</p>" } }, { type: "hero", data: { title: "no heroes in columns" } }] }, { blocks: [{ type: "image", data: { image: "x", caption: "Our team" } }] }] } },
    { type: "cards", data: { title: "Services", items: [{ icon: "shield", title: "Repairs", text: "Fast" }, { icon: "laser", title: "New roofs", text: "Any size", junk: 1 }] } },
    { type: "marquee", data: {} },
    { type: "cta", data: { title: "Call today", buttonHref: "javascript:alert(1)" } },
  ],
  notes: ["The footer was cut off"],
};

describe("mockup answer → blocks", () => {
  it("keeps known sections and fields, in the page's language", () => {
    const r = mockupBlocks(ANSWER, "fa");
    expect(r.blocks.map((b) => b.type)).toEqual(["hero", "columns", "cards", "cta"]);
    const hero = r.blocks[0];
    expect(hero.data.title).toEqual({ en: "", fr: "", fa: "Roofs that last" });
    expect(hero.data.image).toBe(""); // image slots are left for the owner
    expect(hero.style).toEqual({ background: "dark", spaceTop: "xl" });
    const cols = columnsOf(r.blocks[1]);
    expect(r.blocks[1].data.layout).toBe("1-2");
    expect(cols[0].blocks.map((b) => b.type)).toEqual(["richtext"]); // a hero cannot sit in a column
    expect(cols[1].blocks[0].data.caption).toEqual({ en: "", fr: "", fa: "Our team" });
    const cards = r.blocks[2].data.items as Record<string, unknown>[];
    expect(cards).toHaveLength(2);
    expect(cards[1]).not.toHaveProperty("junk");
    expect(cards[1].icon).toBe("check"); // unknown icon → the first allowed option
    expect(r.blocks[3].data.buttonHref).toBe(""); // no javascript: links
    expect(r.menu).toEqual(["Home", "Services", "Contact"]);
    expect(r.notes[0]).toBe("The footer was cut off");
    expect(r.notes.some((n) => /image slot/.test(n))).toBe(true);
  });

  it("turns the design into a full theme and ignores bad values", () => {
    const t = mockupTheme(ANSWER.design, DEFAULT_THEME);
    expect(t.colors.brand).toBe("#1f2a44");
    expect(t.colors.accent).toBe("#ff6a00");
    expect(t.colors.brandDark).toMatch(/^#[0-9a-f]{6}$/);
    expect(t.fontPair).toBe("elegant");
    expect(t.radius).toBe("round");
    expect(t.headerStyle).toBe("light");
    const bad = mockupTheme({ brand: "red;}", fontPair: "comic", radius: 9 }, DEFAULT_THEME);
    expect(bad.colors.brand).toBe(DEFAULT_THEME.colors.brand);
    expect(bad.fontPair).toBe(DEFAULT_THEME.fontPair);
  });

  it("cleans an exact-copy HTML answer", () => {
    const html = mockupHtml('Here you go:\n```html\n<!doctype html><html><body onload="x()"><h1>Hi</h1><script>steal()</script></body></html>\n```');
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).not.toMatch(/script|onload/);
    expect(() => mockupHtml("sorry, I cannot")).toThrow();
  });

  it("tells the model every block it may use", () => {
    const p = mockupSystemPrompt();
    for (const t of ["hero", "columns", "cards", "faq", "contactForm"]) expect(p).toContain(`- ${t} (`);
    expect(p).toContain('"sections"');
  });
});

describe("mockup route", () => {
  const dir = `.tmp-mockup-${process.pid}`;
  beforeAll(() => {
    process.env.EDGEPRESS_STORAGE = "fs";
    process.env.EDGEPRESS_MEDIA = "fs";
    process.env.DATA_DIR = dir;
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
  const form = (fields: Record<string, string | Blob>) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.append(k, v); return new Request("http://x/api/admin/ai/mockup", { method: "POST", body: f }); };

  it("builds a draft page with its mockup, a design draft and nothing live", async () => {
    vision.mockResolvedValueOnce({ text: JSON.stringify(ANSWER), provider: "anthropic", model: "m" });
    const { POST } = await import("@/app/api/admin/ai/mockup/route");
    const before = (await import("@/lib/cms-store")).getTheme;
    const liveBrand = (await before()).colors.brand;
    const res = await POST(form({ action: "page", locale: "en", title: "Roofing", mode: "blocks", design: "1", desktop: new File([PNG], "home.png", { type: "image/png" }) }));
    const d = await res.json();
    expect(res.status).toBe(200);
    expect(d.page.slug).toBe("roofing");
    const { getPages, getTheme } = await import("@/lib/cms-store");
    const page = (await getPages()).find((p) => p.id === d.page.id)!;
    expect(page.status).toBe("draft");
    expect(page.blocks.map((b) => b.type)).toEqual(["hero", "columns", "cards", "cta"]);
    expect(page.mockup?.desktop).toMatch(/^\/api\/media\/[0-9a-f]{32}\.png$/);
    expect((await getTheme()).colors.brand).toBe(liveBrand); // the live design is untouched
    const { getDesignDraft } = await import("@/lib/design-draft");
    expect((await getDesignDraft())?.theme?.colors.brand).toBe("#1f2a44");
    // The vision request carried the image.
    expect(vision.mock.calls[0][0].images[0].mime).toBe("image/png");
  });

  it("rebuilds one section into the page from its stored mockup", async () => {
    const { getPages } = await import("@/lib/cms-store");
    const page = (await getPages()).find((p) => p.slug === "roofing")!;
    vision.mockResolvedValueOnce({ text: JSON.stringify({ sections: [{ type: "cta", data: { title: "Book a free inspection" } }] }), provider: "openai", model: "m" });
    const { POST } = await import("@/app/api/admin/ai/mockup/route");
    const res = await POST(new Request("http://x/api/admin/ai/mockup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "section", pageId: page.id, blockId: page.blocks[3].id, locale: "en" }) }));
    const d = await res.json();
    expect(res.status).toBe(200);
    expect(d.block.type).toBe("cta");
    expect(d.block.data.title.en).toBe("Book a free inspection");
    expect(vision.mock.lastCall![0].prompt).toContain("section 4");
  });

  it("refuses files that are not images", async () => {
    const { POST } = await import("@/app/api/admin/ai/mockup/route");
    const res = await POST(form({ action: "page", locale: "en", title: "X", desktop: new File([new TextEncoder().encode("<svg/>")], "x.svg") }));
    expect(res.status).toBe(415);
  });
});
