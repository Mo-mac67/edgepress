import { beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

beforeAll(() => {
  process.env.EDGEPRESS_STORAGE = "fs";
  process.env.EDGEPRESS_MEDIA = "fs";
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "ep-fixes41-"));
  process.env.ADMIN_SECRET = "fixes-41-test-secret-not-for-production-12345678";
});

// The design publish fails once when asked (to see the template's Publish put everything back).
const failDesign = { on: false };
vi.mock("@/lib/design-draft", async (orig) => {
  const real = await orig<typeof import("@/lib/design-draft")>();
  return { ...real, publishDesignDraft: vi.fn(async () => { if (failDesign.on) throw new Error("D1 hiccup"); return real.publishDesignDraft(); }) };
});
const role = { now: "super" as "super" | "admin" };
vi.mock("@/lib/admin-auth", async (orig) => {
  const real = await orig<typeof import("@/lib/admin-auth")>();
  return { ...real, getRole: vi.fn(async () => role.now), hasAdminTab: vi.fn(async () => true), getAdminAccess: vi.fn(async () => ({ role: role.now, tabs: null })), getAdminUsername: vi.fn(async () => role.now) };
});

import { getDesignDraft, saveDesignDraft } from "@/lib/design-draft";
import { discardTemplate, installTemplate, pendingTemplate, publishTemplate } from "@/lib/site-template-install";
import { getPages, savePage, snapshotRevision } from "@/lib/cms-store";
const createPage = async (p: Partial<Page>): Promise<Page> => {
  const page = { id: Math.random().toString(36).slice(2, 10), status: "draft", description: { en: "", fr: "" }, blocks: [], mode: "blocks", updatedAt: new Date().toISOString(), ...p } as Page;
  await savePage(page);
  return page;
};
import type { Page } from "@/lib/cms-types";

describe("a template's Discard and Publish (4.1)", () => {
  it("Discard brings back the design draft the owner had before", async () => {
    const mine = await saveDesignDraft({ theme: { accent: "#123456" } as never }, "super", "Appearance");
    await installTemplate("salon", { by: "super" });
    expect((await getDesignDraft())?.source).toMatch(/^Template:/);
    expect(await discardTemplate()).toBe(true);
    expect(await getDesignDraft()).toEqual(mine);
  });

  it("Publish is all or nothing: a failure puts the pages back and keeps the template ready", async () => {
    await installTemplate("bistro", { by: "super" });
    const before = JSON.stringify((await getPages()).filter((p) => !p.trashed).map((p) => [p.id, p.status, !!p.staged]));
    failDesign.on = true;
    await expect(publishTemplate()).rejects.toThrow(/D1 hiccup/);
    failDesign.on = false;
    expect(JSON.stringify((await getPages()).filter((p) => !p.trashed).map((p) => [p.id, p.status, !!p.staged]))).toBe(before);
    expect(await pendingTemplate()).not.toBeNull();
    const r = await publishTemplate();
    expect(r?.published).toBeGreaterThan(0);
    expect(r?.design).toBe(true);
    expect(await pendingTemplate()).toBeNull();
  });
});

describe("version history and Undo (4.1)", () => {
  it("keeps a version for every publish that changes what visitors get, even only the description", async () => {
    const page = await createPage({ slug: "undo-41", title: { en: "Undo", fr: "" } } as Partial<Page>);
    const ids: (string | undefined)[] = [];
    for (const d of ["first", "second", "third"]) {
      const cur = (await getPages()).find((p) => p.id === page.id)!;
      await savePage({ ...cur, status: "published", description: { en: d, fr: "" } });
      ids.push(await snapshotRevision(page.id));
    }
    expect(new Set(ids).size).toBe(3);
    // Nothing changed: no new version.
    expect(await snapshotRevision(page.id)).toBe(ids[2]);
  });
});

describe("removing a live page (4.1)", () => {
  it("counts a scheduled page whose time has come as live: a team member cannot trash it", async () => {
    const { DELETE } = await import("@/app/api/admin/pages/[id]/route");
    const page = await createPage({ slug: "due-41", title: { en: "Due", fr: "" } } as Partial<Page>);
    const cur = (await getPages()).find((p) => p.id === page.id)!;
    await savePage({ ...cur, status: "draft", publishAt: new Date(Date.now() - 60_000).toISOString() });
    role.now = "admin";
    const { saveSettings, getSettings } = await import("@/lib/cms-store");
    await saveSettings({ ...(await getSettings()), requireApproval: true });
    try {
      const res = await DELETE(new Request(`https://x/api/admin/pages/${page.id}`, { method: "DELETE" }), { params: Promise.resolve({ id: page.id }) });
      expect(res.status).toBe(403);
      expect((await getPages()).find((p) => p.id === page.id)?.trashed).toBeFalsy();
    } finally { role.now = "super"; }
  });
});

describe("mockups (4.1)", () => {
  it("keeps the mockup images private, and puts cut-out photos into the working copy of a live page", async () => {
    const { mediaAccess } = await import("@/lib/media-security");
    expect(mediaAccess(["mockup-src", `${"a".repeat(32)}.png`])).toBe("private");
    expect(mediaAccess(["mockup-src", "../x.png"])).toBe("deny");
    const { POST } = await import("@/app/api/admin/ai/mockup/route");
    const page = await createPage({ slug: "mock-41", title: { en: "Mock", fr: "" }, status: "published", blocks: [{ id: "h1", type: "hero", data: { title: { en: "Hi", fr: "" }, image: "" } }] } as Partial<Page>);
    const res = await POST(new Request("https://x/api/admin/ai/mockup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "images", pageId: page.id, fills: [{ blockId: "h1", path: ["image"], url: "/api/media/cut-1.jpg" }] }) }));
    expect((await res.json()).filled).toBe(1);
    const after = (await getPages()).find((p) => p.id === page.id)!;
    expect((after.blocks[0].data as { image: string }).image).toBe(""); // visitors: unchanged
    expect((after.staged?.blocks?.[0].data as { image: string }).image).toBe("/api/media/cut-1.jpg");
  });
});

describe("backups (4.1)", () => {
  it("leave customer data out of a plain download unless asked, and never hold secrets", async () => {
    const { writeJsonDoc } = await import("@/lib/storage");
    await writeJsonDoc("lead-item-l41.json", { id: "l41", name: "Jane", email: "jane@example.com" });
    await writeJsonDoc("giftcard-item-0123456789abcdef0123456789abcdef.json", { id: "x", code: "AAAA-BBBB-CCCC-DDDD" });
    await writeJsonDoc("payments.json", { stripeSecretKey: "sk_live_should_not_leave" });
    const { exportRedacted } = await import("@/lib/backup");
    const site = await exportRedacted();
    expect(Object.keys(site.docs).some((k) => k.startsWith("lead-item-") || k.startsWith("giftcard-item-"))).toBe(false);
    expect(Object.keys(site.docs).some((k) => k.startsWith("cms-pages"))).toBe(true);
    expect(JSON.stringify(site)).not.toContain("sk_live_should_not_leave");
    const people = await exportRedacted({ people: true });
    expect(people.docs["lead-item-l41.json"]).toBeTruthy();
    expect(JSON.stringify(people)).not.toContain("sk_live_should_not_leave");
  });

  it("put media files back at their own addresses, only those the Media library lists and of the right type", async () => {
    const { addMedia } = await import("@/lib/cms-store");
    const { getMediaBlob } = await import("@/lib/media-r2");
    const { POST } = await import("@/app/api/admin/media/restore/route");
    const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
    await addMedia({ id: "r41", key: "abcdef123456.png", url: "/api/media/abcdef123456.png", filename: "a.png", size: png.length, kind: "image", uploadedAt: new Date().toISOString() });
    const send = (key: string, bytes: Uint8Array) => { const fd = new FormData(); fd.append("key", key); fd.append("file", new File([bytes.slice().buffer], "f")); return POST(new Request("https://x/api/admin/media/restore", { method: "POST", body: fd })); };
    expect((await send("abcdef123456.png", png)).status).toBe(200);
    expect((await getMediaBlob("abcdef123456.png"))?.bytes.length).toBe(png.length);
    expect((await send("notlisted12345.png", png)).status).toBe(404);
    expect((await send("abcdef123456.png", new TextEncoder().encode("<html>no</html>"))).status).toBe(415);
    expect((await send("../etc/passwd", png)).status).toBe(422);
  });
});
