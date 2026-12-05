import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { rmSync } from "node:fs";
import { isLive, type Page } from "@edgepress/core/types";

// Who is signed in: the owner ("super") or a team member ("admin") while "Require approval" is on.
const who = vi.hoisted(() => ({ role: "super" as "super" | "admin" }));
vi.mock("@/lib/admin-auth", () => ({
  hasAdminTab: async () => true,
  getRole: async () => who.role,
  getAdminUsername: async () => (who.role === "super" ? "owner" : "member"),
  getAdminAccess: async () => ({ role: who.role, tabs: who.role === "super" ? null : ["pages"] }),
}));
vi.mock("@/lib/seo", async (orig) => ({ ...(await orig<object>()), pingIndexNow: async () => undefined }));

const dir = `.tmp-gate-${process.pid}`;
beforeAll(async () => {
  process.env.EDGEPRESS_STORAGE = "fs";
  process.env.DATA_DIR = dir;
  const store = await import("@/lib/cms-store");
  await store.saveSettings({ ...(await store.getSettings()), requireApproval: true });
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const html = (s: string) => [{ id: "b1", type: "richtext", data: { html: { en: `<p>${s}</p>`, fr: "" } } }];
const text = (p: Page) => JSON.stringify(p.blocks);
async function stored(id: string): Promise<Page> {
  return (await (await import("@/lib/cms-store")).getPages()).find((p) => p.id === id)!;
}
async function put(id: string, body: Record<string, unknown>) {
  const { PUT } = await import("@/app/api/admin/pages/[id]/route");
  const res = await PUT(new Request(`http://x/api/admin/pages/${id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ base: (await stored(id)).rev, ...body }) }), { params: Promise.resolve({ id }) });
  return { status: res.status, json: await res.json() };
}
async function newPage(slug: string, blocks = html("start")): Promise<string> {
  const store = await import("@/lib/cms-store");
  const page = { ...store.blankPage(slug, slug), blocks } as Page;
  await store.savePage(page);
  return page.id;
}
const PAST = "2000-01-01T00:00:00.000Z";
const FUTURE = "2999-01-01T00:00:00.000Z";

describe("working copy and approval", () => {
  it("a team member cannot put a draft live by scheduling it", async () => {
    const id = await newPage("gate-schedule");
    who.role = "admin";
    const r = await put(id, { intent: "draft", publishAt: PAST, blocks: html("member") });
    expect(r.status).toBe(200);
    const p = await stored(id);
    expect(p.publishAt).toBeUndefined();
    expect(isLive(p)).toBe(false);
    expect(text(p)).toContain("member"); // the draft itself is theirs to edit
    who.role = "super";
  });

  it("a team member's edits to a scheduled page wait for approval, due or not", async () => {
    for (const when of [PAST, FUTURE]) {
      const id = await newPage(`gate-sched-${when.slice(0, 4)}`);
      who.role = "super";
      await put(id, { intent: "draft", publishAt: when, blocks: html("approved") });
      expect((await stored(id)).publishAt).toBe(when); // the owner may schedule
      who.role = "admin";
      await put(id, { intent: "draft", blocks: html("unreviewed") });
      const p = await stored(id);
      expect(text(p)).toContain("approved"); // what goes (or went) live is unchanged
      expect(JSON.stringify(p.staged)).toContain("unreviewed");
      who.role = "super";
    }
  });

  it("edits to a live page in the Trash stay in the working copy", async () => {
    const id = await newPage("gate-trash");
    await put(id, { intent: "publish", blocks: html("was live") });
    const store = await import("@/lib/cms-store");
    await store.deletePage(id, false);
    who.role = "admin";
    await put(id, { intent: "draft", blocks: html("sneaky") });
    const p = await stored(id);
    expect(p.status).toBe("published");
    expect(text(p)).toContain("was live");
    expect(JSON.stringify(p.staged)).toContain("sneaky");
    who.role = "super";
  });

  it("unpublish keeps the live version in the history", async () => {
    const id = await newPage("gate-unpublish");
    await put(id, { intent: "publish", blocks: html("live one") });
    await put(id, { intent: "draft", blocks: html("working two") });
    const r = await put(id, { intent: "unpublish" });
    expect(r.status).toBe(200);
    const p = await stored(id);
    expect(p.status).toBe("draft");
    expect(text(p)).toContain("working two");
    const { readJsonDoc } = await import("@/lib/storage");
    const revs = await readJsonDoc<{ snapshot: Page }[]>(`cms-rev-${id}.json`, []);
    expect(revs.some((x) => text(x.snapshot).includes("live one"))).toBe(true);
  });

  it("restoring a version keeps the working copy in the history and the current address", async () => {
    const store = await import("@/lib/cms-store");
    const id = await newPage("gate-restore", html("version one"));
    await put(id, { intent: "publish", blocks: html("version one") });
    await put(id, { intent: "publish", blocks: html("version two") });
    await put(id, { intent: "draft", slug: "gate-restore-new", blocks: html("unsaved work") });
    const revs = (await import("@/lib/storage")).readJsonDoc<{ id: string; snapshot: Page }[]>(`cms-rev-${id}.json`, []);
    const one = (await revs).find((x) => text(x.snapshot).includes("version one"))!;
    who.role = "admin";
    const page = await store.restoreRevisionToDraft(id, one.id, "member", false);
    who.role = "super";
    expect(text(page!)).toContain("version two"); // live content untouched
    expect(JSON.stringify(page!.staged)).toContain("version one");
    expect(page!.staged?.slug).toBe("gate-restore-new"); // not moved back to an old address
    const after = await (await import("@/lib/storage")).readJsonDoc<{ snapshot: Page }[]>(`cms-rev-${id}.json`, []);
    expect(after.some((x) => text(x.snapshot).includes("unsaved work"))).toBe(true);
  });
});
