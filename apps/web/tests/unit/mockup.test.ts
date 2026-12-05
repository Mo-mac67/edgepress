import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { rmSync } from "node:fs";
import { fillImageSlots, mockupBlocks, mockupBox, mockupHtml, mockupSite, mockupSystemPrompt, mockupTheme } from "@edgepress/core/mockup";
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

// 3.8.3: a salon booking mockup the way a vision model reads it (photos located, header and footer described).
const SALON = {
  pageTitle: "Book Your Appointment",
  design: { brand: "#4a3428", accent: "#8a5a3c", bg: "#f8f3ee", ink: "#2b211c", fontPair: "elegant", radius: "soft", headerStyle: "light" },
  site: {
    brandName: "Shadan", logoBox: [0.08, 0.005, 0.1, 0.045], menu: ["Home", "Services", "Gallery", "About", "Contact"], headerButton: "Book now", headerLayout: "inline", topBar: "",
    footer: { style: "dark", columns: [{ title: "Quick links", links: ["Services", "Gallery", "Reviews"] }], address: "1234 Willow Lane", phone: "", hours: "Mon–Fri 10–7", social: ["Instagram", "TikTok", "myspace", "Twitter"] },
  },
  sections: [
    { type: "hero", data: { eyebrow: "Luxury nail studio", title: "Book Your Appointment", image: { box: [0.55, 0.06, 0.45, 0.2] } } },
    { type: "booking", data: { title: "Select service", subtitle: "Choose the service you'd like to book." } },
    { type: "columns", data: { layout: "1-1", columns: [{ blocks: [{ type: "image", data: { image: [55, 70, 20, 10] } }] }, { blocks: [{ type: "image", data: { image: "" } }] }] } },
    { type: "team", data: { title: "Our artists", members: [{ name: "Sara", image: { box: [0.1, 0.8, 0.1, 0.1] } }, { name: "Mina", image: [2, 3, 4, 5000] }] } },
  ],
  services: [{ name: "Classic Manicure", price: "$30", duration: "30 min" }, { name: "Builder Gel", price: "$65" }, { price: "$1" }],
};

describe("mockup 3.8.3: photos, booking, header and footer", () => {
  it("reads boxes as fractions, percentages or {box}, and refuses unusable ones", () => {
    expect(mockupBox([0.5, 0.1, 0.2, 0.3])).toEqual([0.5, 0.1, 0.2, 0.3]);
    expect(mockupBox({ box: [50, 10, 20, 30] })).toEqual([0.5, 0.1, 0.2, 0.3]);
    expect(mockupBox([0.9, 0.1, 0.5, 0.2])).toEqual([0.9, 0.1, 0.1, 0.2]); // clipped to the image
    for (const bad of ["", null, [1, 2, 3], [0.1, 0.1, 0.001, 0.2], [1.5, 0, 200, 10], [-0.1, 0, 0.2, 0.2], ["a", 0, 0.2, 0.2]]) expect(mockupBox(bad)).toBeNull();
  });

  it("keeps the booking section, lists where each photo goes and leaves the fields empty until filled", () => {
    const r = mockupBlocks(SALON, "en");
    expect(r.blocks.map((b) => b.type)).toEqual(["hero", "booking", "columns", "team"]);
    expect(r.pageTitle).toBe("Book Your Appointment");
    const hero = r.blocks[0], team = r.blocks[3];
    const inCol = columnsOf(r.blocks[2])[0].blocks[0];
    expect(r.slots).toEqual([
      { blockId: hero.id, path: ["image"], box: [0.55, 0.06, 0.45, 0.2] },
      { blockId: inCol.id, path: ["image"], box: [0.55, 0.7, 0.2, 0.1] },
      { blockId: team.id, path: ["members", 0, "image"], box: [0.1, 0.8, 0.1, 0.1] },
    ]);
    expect(hero.data.image).toBe("");
    expect(r.notes.some((n) => n.startsWith("Services shown in the mockup: Classic Manicure ($30, 30 min); Builder Gel ($65)."))).toBe(true);
    expect(r.notes.some((n) => /2 image slot\(s\) without a photo/.test(n))).toBe(true); // the second column and Mina
  });

  it("reads the header and footer as settings, keeping only real social networks", () => {
    const site = mockupSite(SALON.site, "en");
    expect(site.brandName).toBe("Shadan");
    expect(site.logoBox).toEqual([0.08, 0.005, 0.1, 0.045]);
    expect(site.menu).toEqual(["Home", "Services", "Gallery", "About", "Contact"]);
    expect(site.chrome.headerLayout).toBe("inline");
    expect(site.chrome.headerCta).toEqual({ label: { en: "Book now", fr: "" } });
    expect(site.chrome.topBar).toBeUndefined();
    expect(site.chrome.footerStyle).toBe("dark");
    expect(site.chrome.address).toBe("1234 Willow Lane");
    expect(site.chrome.phone).toBeUndefined();
    expect(site.footerColumns).toEqual([{ title: "Quick links", links: ["Services", "Gallery", "Reviews"] }]);
    expect(site.social).toEqual(["instagram", "tiktok", "x"]);
    // An older answer with only "menu" still gives the menu.
    expect(mockupSite(undefined, "en", ["Home", "Shop"]).menu).toEqual(["Home", "Shop"]);
    expect(mockupSite(undefined, "en").chrome.headerCta).toEqual({ hidden: true });
  });

  it("fills only empty image slots, with this site's media, at real image fields", () => {
    const r = mockupBlocks(SALON, "en");
    const hero = r.blocks[0], team = r.blocks[3];
    const { blocks, filled } = fillImageSlots(r.blocks, [
      { blockId: hero.id, path: ["image"], url: "/api/media/abc123.jpg" },
      { blockId: team.id, path: ["members", 0, "image"], url: "/api/media/def456.jpg" },
      { blockId: team.id, path: ["members", 1, "image"], url: "https://evil.example/x.jpg" },
      { blockId: team.id, path: ["title"], url: "/api/media/ghi.jpg" },
      { blockId: "nope", path: ["image"], url: "/api/media/x.jpg" },
      { blockId: hero.id, path: ["image"], url: "/api/media/second.jpg" },
    ]);
    expect(filled).toBe(2);
    expect(blocks[0].data.image).toBe("/api/media/abc123.jpg");
    expect((blocks[3].data.members as { image: string }[])[0].image).toBe("/api/media/def456.jpg");
    expect((blocks[3].data.members as { image: string }[])[1].image).toBe("");
    expect(r.blocks[0].data.image).toBe(""); // the input is not changed
  });

  it("tells the model about booking, photo boxes and the header and footer", () => {
    const p = mockupSystemPrompt();
    expect(p).toContain("- booking (");
    expect(p).toContain('"box":[x,y,w,h]');
    expect(p).toContain('"site"');
    expect(p).toContain('"pageTitle"');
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
    expect(page.mockup?.desktop).toMatch(/^\/api\/media\/mockup-src\/[0-9a-f]{32}\.png$/); // 4.1: private, not in Media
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

  it("3.8.3: names the page from the mockup, drafts its header and footer, then places the cut photos and logo", async () => {
    vision.mockResolvedValueOnce({ text: JSON.stringify(SALON), provider: "openai", model: "gpt-4.1" });
    const { POST } = await import("@/app/api/admin/ai/mockup/route");
    const { getPages, getSettings, saveSettings } = await import("@/lib/cms-store");
    await saveSettings({ ...(await getSettings()), address: "9 Real Street" });
    const res = await POST(form({ action: "page", locale: "en", title: "", mode: "blocks", design: "1", desktop: new File([PNG], "ChatGPT Image Nov 29.png", { type: "image/png" }) }));
    const d = await res.json();
    expect(res.status).toBe(200);
    expect(d.page.title).toBe("Book Your Appointment");
    expect(d.page.slug).toBe("book-your-appointment");
    expect(d.slots).toHaveLength(3);
    expect(d.logoBox).toEqual([0.08, 0.005, 0.1, 0.045]);
    const { getDesignDraft } = await import("@/lib/design-draft");
    const draft = (await getDesignDraft())!;
    expect(draft.brand?.brandName).toBe("Shadan");
    expect(draft.brand?.footerTagline).toEqual({ en: "", fr: "" }); // no "This site runs on EdgePress."
    expect(draft.brand?.chrome?.headerTagline).toEqual({ en: "", fr: "" }); // no "Powered by EdgePress" by the logo
    const chrome = draft.brand!.chrome!;
    expect(chrome.headerCta?.href).toBe("book-your-appointment"); // the button opens the page with the booking form
    expect(chrome.address).toBeUndefined(); // Site info already has a real address
    expect(chrome.hours).toBe("Mon–Fri 10–7");
    // The menu links to the pages that exist (the starter site has About and Contact); the rest are listed.
    expect(draft.nav?.map((n) => [n.label.en, n.href])).toEqual([["Home", ""], ["About", "about"], ["Contact", "contact"]]);
    expect(d.notes.some((n: string) => /no page yet: Services, Gallery, Reviews\./.test(n))).toBe(true);
    expect(d.notes.some((n: string) => /instagram, tiktok, x/.test(n))).toBe(true);

    const page = (await getPages()).find((p) => p.id === d.page.id)!;
    const fills = d.slots.map((s: { blockId: string; path: (string | number)[] }, i: number) => ({ blockId: s.blockId, path: s.path, url: `/api/media/cut${i}.jpg` }));
    const r2 = await POST(new Request("http://x/api/admin/ai/mockup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "images", pageId: page.id, fills, logo: "/api/media/logo.png" }) }));
    expect(await r2.json()).toEqual({ ok: true, filled: 3, logo: true });
    const after = (await getPages()).find((p) => p.id === d.page.id)!;
    expect(after.blocks[0].data.image).toBe("/api/media/cut0.jpg");
    expect((await getDesignDraft())!.brand!.chrome!.logo).toBe("/api/media/logo.png");
    expect((await getDesignDraft())!.brand!.chrome!.hours).toBe("Mon–Fri 10–7"); // the rest of the header and footer kept
    const bad = await POST(new Request("http://x/api/admin/ai/mockup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "images", pageId: page.id, logo: "https://evil.example/x.png" }) }));
    expect(await bad.json()).toEqual({ ok: true, filled: 0, logo: false });
  });

  it("refuses files that are not images", async () => {
    const { POST } = await import("@/app/api/admin/ai/mockup/route");
    const res = await POST(form({ action: "page", locale: "en", title: "X", desktop: new File([new TextEncoder().encode("<svg/>")], "x.svg") }));
    expect(res.status).toBe(415);
  });
});
