import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";

const dir = `.tmp-site-templates-${process.pid}`;
beforeAll(() => {
  process.env.EDGEPRESS_STORAGE = "fs";
  process.env.EDGEPRESS_MEDIA = "fs";
  process.env.DATA_DIR = dir;
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// "Fill with my business": the AI answer is replaced by a predictable one.
vi.mock("@/lib/ai/features", () => ({ adaptTexts: vi.fn(async (strings: string[]) => strings.map((s) => `Adapted: ${s}`)) }));

const PUBLIC = join(import.meta.dirname, "..", "..", "public");

/** Every value under `key` anywhere in a block tree. */
function valuesOf(v: unknown, key: string, out: unknown[] = []): unknown[] {
  if (Array.isArray(v)) v.forEach((x) => valuesOf(x, key, out));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (k === key) out.push(x); valuesOf(x, key, out); }
  return out;
}

describe("4.0 built-in site templates", () => {
  it("eight complete templates: valid blocks and icons, working links, existing pictures, honest placeholders", async () => {
    const { SITE_TEMPLATES, templateNav } = await import("@/lib/site-templates");
    const { BLOCKS } = await import("@/lib/cms-types");
    expect(SITE_TEMPLATES.map((t) => t.id)).toEqual(["salon", "bistro", "clinic", "builder", "portfolio", "counsel", "pulse", "gather"]);
    const ICONS = new Set((BLOCKS.cards.fields.find((f) => f.key === "items")?.itemFields?.find((f) => f.key === "icon")?.options ?? []).map((o) => o.value));
    expect(ICONS.size).toBeGreaterThan(10);
    for (const t of SITE_TEMPLATES) {
      const pages = t.pages();
      const slugs = pages.map((p) => p.slug);
      expect(new Set(slugs).size, t.id).toBe(slugs.length);
      expect(slugs[0], t.id).toBe("");
      expect(pages.length, t.id).toBeGreaterThanOrEqual(4);
      expect(pages.length, t.id).toBeLessThanOrEqual(6);
      // The menu, the header button, the footer and every button lead to one of the template's pages.
      const internal = (href: string) => href.replace(/^\//, "");
      const links = [...templateNav(t).map((n) => n.href), t.chrome.headerCta?.href ?? "", ...(t.chrome.footerColumns ?? []).flatMap((c) => c.links.map((l) => l.href))];
      for (const p of pages) for (const k of ["primaryHref", "secondaryHref", "buttonHref", "linkHref", "href"]) links.push(...(valuesOf(p.blocks, k) as string[]));
      for (const href of links.filter(Boolean)) expect(slugs, `${t.id}: ${href}`).toContain(internal(href));
      for (const p of pages) {
        for (const blk of p.blocks) expect(BLOCKS[blk.type], `${t.id}/${p.slug}: ${blk.type}`).toBeTruthy();
        for (const icon of valuesOf(p.blocks, "icon")) expect(ICONS.has(icon as string), `${t.id}/${p.slug}: icon ${icon}`).toBe(true);
        for (const img of valuesOf(p.blocks, "image").filter(Boolean) as string[]) expect(existsSync(join(PUBLIC, img)), `${t.id}: ${img}`).toBe(true);
        // Reviews and people are placeholders, and placeholder reviews never get review markup.
        for (const blk of p.blocks.filter((x) => x.type === "testimonials")) {
          expect(blk.data.showSchema).toBe(false);
          for (const it of blk.data.items as { quote: { en: string } }[]) expect(it.quote.en).toMatch(/^Add a real review here/);
        }
        for (const blk of p.blocks.filter((x) => x.type === "team")) for (const m of blk.data.members as { name: { en: string } }[]) expect(m.name.en).toBe("Team member");
      }
      expect(existsSync(join(PUBLIC, "site-templates", t.id, "preview.jpg")), `${t.id} preview`).toBe(true);
      expect(t.theme.tokens).toEqual({}); // the site's own tokens do not distort the template
    }
  });

  it("installs as drafts, discards exactly, then publishes everything at once", async () => {
    const store = await import("@/lib/cms-store");
    const inst = await import("@/lib/site-template-install");
    const { getDesignDraft } = await import("@/lib/design-draft");
    const liveTheme = await store.getTheme();
    // A live contact page (the starter content has one), a draft at "services" and a page the template does not have.
    const seeded = (await store.getPages()).find((p) => p.slug === "contact" && !p.trashed)!;
    const contact = { ...seeded, status: "published" as const, blocks: [{ id: "c1", type: "header" as const, data: { title: { en: "Old contact", fr: "" } } }] };
    const services = { ...store.blankPage("services", "My draft services"), blocks: [{ id: "s1", type: "header" as const, data: { title: { en: "Draft services", fr: "" } } }] };
    const other = { ...store.blankPage("other", "Other"), status: "published" as const };
    await store.savePages([contact, services, other]);
    expect((await store.getPages()).filter((p) => ["contact", "services", "other"].includes(p.slug)).length).toBe(3);

    const r = await inst.installTemplate("salon", { brandName: "Shadan Nails", by: "super" });
    expect(r.pages).toBe(6);
    const draft = await getDesignDraft();
    expect(draft?.source).toBe("Template: Petal");
    expect(draft?.brand?.brandName).toBe("Shadan Nails");
    expect(draft?.brand?.chrome?.headerLayout).toBe("centered");
    expect((await store.getTheme()).colors.accent).toBe(liveTheme.colors.accent); // visitors: unchanged
    let pages = await store.getPages();
    const live = pages.find((p) => p.id === contact.id)!;
    expect(live.status).toBe("published");
    expect(live.blocks[0].data.title).toEqual({ en: "Old contact", fr: "" }); // visitors keep the live page…
    expect(live.staged?.blocks?.some((b) => b.type === "contactForm")).toBe(true); // …the template is its working copy
    const replaced = pages.find((p) => p.id === services.id)!;
    expect(replaced.status).toBe("draft");
    expect(replaced.blocks.some((b) => b.type === "pricing")).toBe(true);
    const home = pages.find((p) => p.slug === "" && !p.trashed)!;
    expect(home.id).toBe(r.homeId);
    expect((home.staged?.title ?? home.title).en).toBe("Shadan Nails"); // the live home gets it as its working copy
    expect(JSON.stringify(pages)).not.toContain("{brand}");
    expect(pages.filter((p) => !p.trashed && /^(gallery|about|book)(-\d+)?$/.test(p.slug)).map((p) => p.slug).sort()).toEqual(["about", "book", "gallery"]);

    // Pictures that can be generated: places and work, never people.
    const slots = await inst.pendingPhotoSlots();
    expect(slots.length).toBeGreaterThan(5);
    const blocksById = new Map(pages.flatMap((p) => (p.staged?.blocks ?? p.blocks).map((b) => [b.id, b.type] as const)));
    expect(new Set(slots.map((s) => blocksById.get(s.blockId)))).toEqual(new Set(["hero", "gallery", "imageText"]));

    // Texts for the business: placeholders and prices are kept.
    const services2 = pages.find((p) => p.id === services.id)!;
    expect(await inst.fillTemplatePage(services2.id, "Nail studio in Toronto", "super")).toBeGreaterThan(5);
    const filled = (await store.getPages()).find((p) => p.id === services.id)!;
    const plan = (filled.blocks.find((b) => b.type === "pricing")!.data.plans as { name: { en: string }; price: { en: string } }[])[0];
    expect(plan.name.en).toMatch(/^Adapted: /);
    expect(plan.price.en).toBe("$35");
    await expect(inst.fillTemplatePage(other.id, "Nail studio", "super")).rejects.toThrow(/not part of the template/);

    expect(await inst.discardTemplate()).toBe(true);
    pages = await store.getPages();
    expect(pages.find((p) => p.id === contact.id)!.staged).toBeUndefined();
    expect(pages.find((p) => p.id === services.id)!.blocks[0].data.title).toEqual({ en: "Draft services", fr: "" });
    expect(pages.filter((p) => !p.trashed && ["gallery", "book"].includes(p.slug))).toEqual([]); // new pages: to the Trash
    expect(pages.filter((p) => !p.trashed && ["", "about"].includes(p.slug)).every((p) => !p.staged && p.status === "published")).toBe(true);
    expect(await getDesignDraft()).toBeNull();
    expect(await inst.pendingTemplate()).toBeNull();

    // Install another one over nothing, then publish: design, menu, header and pages go live together.
    await inst.installTemplate("builder", { by: "super" });
    const res = await inst.publishTemplate();
    expect(res).toEqual({ published: 5, design: true });
    const theme = await store.getTheme();
    expect(theme.colors.accent).toBe("#f59e0b");
    expect((await store.getNav()).map((n) => n.href)).toEqual(["", "services", "projects", "about", "quote"]);
    const settings = await store.getSettings();
    expect(settings.topBar?.enabled).toBe(true);
    expect(settings.headerCta?.href).toBe("/quote");
    pages = await store.getPages();
    const liveHome = pages.find((p) => p.slug === "" && !p.trashed)!;
    expect(liveHome.status).toBe("published");
    expect(liveHome.blocks[0].type).toBe("hero");
    expect(liveHome.lastPublishRevision).toBeTruthy(); // Undo publish works per page
    expect(pages.find((p) => p.id === other.id)!.status).toBe("published"); // pages the template does not have stay
    expect(await inst.pendingTemplate()).toBeNull();
    expect(await inst.publishTemplate()).toBeNull();
  });
});
