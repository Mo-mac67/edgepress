import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";

const dir = `.tmp-design-${process.pid}`;
beforeAll(() => {
  process.env.EDGEPRESS_STORAGE = "fs";
  process.env.DATA_DIR = dir;
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("design draft", () => {
  it("keeps the live design until Publish, then can undo", async () => {
    const store = await import("@/lib/cms-store");
    const d = await import("@/lib/design-draft");
    const live = await store.getTheme();
    await store.saveTheme({ ...live, customBodyHtml: "<script>live()</script>" });
    const before = await store.getTheme();
    const brand = before.colors.brand === "#123456" ? "#654321" : "#123456";

    await d.saveDesignDraft({ theme: { ...before, colors: { ...before.colors, brand }, customBodyHtml: "<script>evil()</script>" } }, "super", "Appearance");
    await d.saveDesignDraft({ nav: [{ id: "n1", label: { en: "Only", fr: "" }, href: "only" }] }, "super", "AI site builder");
    expect((await store.getTheme()).colors.brand).toBe(before.colors.brand); // visitors: unchanged
    const draft = await d.getDesignDraft();
    expect(draft?.theme?.colors.brand).toBe(brand); // a later draft did not drop the theme
    expect(draft?.nav).toHaveLength(1);
    expect((await d.draftedDesign())?.nav[0].href).toBe("only");

    expect(await d.publishDesignDraft()).toBe(true);
    const after = await store.getTheme();
    expect(after.colors.brand).toBe(brand);
    expect(after.customBodyHtml).toBe("<script>live()</script>"); // custom code is never taken from a draft
    expect((await store.getNav())[0].href).toBe("only");
    expect(await d.getDesignDraft()).toBeNull();

    // The menu is edited in Menus after the publish: undo brings the old design back but keeps that newer menu.
    await store.saveNav([{ id: "m2", label: { en: "Later", fr: "" }, href: "later" }] as never);
    expect(await d.undoDesignPublish()).toEqual({ ok: true, kept: ["menu"] });
    expect((await store.getTheme()).colors.brand).toBe(before.colors.brand);
    expect((await store.getTheme()).customBodyHtml).toBe("<script>live()</script>");
    expect((await store.getNav())[0].href).toBe("later");
    expect(await d.hasDesignUndo()).toBe(false);
    expect((await d.undoDesignPublish()).ok).toBe(false);
  });
});

describe("page working copy", () => {
  it("saves only when nobody changed the page since the editor's revision", async () => {
    const store = await import("@/lib/cms-store");
    const page = store.blankPage("rev-test", "Rev");
    await store.savePage(page);
    const stored = (await store.getPages()).find((p) => p.id === page.id)!;
    const rev = stored.rev ?? 0;
    const ok = await store.savePageChecked(page.id, rev, (cur) => ({ ...cur, staged: { title: { en: "Draft", fr: "" } } }));
    expect("page" in ok && ok.page.rev).toBe(rev + 1);
    const late = await store.savePageChecked(page.id, rev, (cur) => ({ ...cur, title: { en: "Overwrite", fr: "" } }));
    expect("conflict" in late).toBe(true);
    expect((await store.getPages()).find((p) => p.id === page.id)!.title.en).toBe("Rev");
    // Any other save raises the revision too, so the editor notices it.
    await store.savePage({ ...(await store.getPages()).find((p) => p.id === page.id)!, title: { en: "Elsewhere", fr: "" } });
    expect((await store.getPages()).find((p) => p.id === page.id)!.rev).toBe(rev + 2);
  });
});
