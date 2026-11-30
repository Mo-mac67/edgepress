import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/admin-auth", () => ({ getAdminAccess: async () => null }));
vi.mock("@/lib/audit-store", () => ({ logAudit: async () => {} }));

import { gateSave, withStaged } from "@/lib/publishing";
import { isValidPreview, previewToken } from "@/lib/preview";
import type { Page } from "@/lib/cms-types";

const page = (over: Partial<Page> = {}): Page => ({ id: "p1", slug: "about", status: "published", title: { en: "About", fr: "" }, description: { en: "", fr: "" }, blocks: [], updatedAt: "2030-01-01T00:00:00Z", ...over } as Page);

describe("approval gate", () => {
  it("keeps a live page as it is and stages the member's edits", () => {
    const live = page();
    const out = gateSave(live, { ...live, title: { en: "New", fr: "" }, status: "draft" }, "member");
    expect(out.title).toEqual({ en: "About", fr: "" });
    expect(out.status).toBe("published");
    expect(out.staged?.title).toEqual({ en: "New", fr: "" });
    expect(out.review?.state).toBe("requested");
    expect(withStaged(out).title).toEqual({ en: "New", fr: "" });
  });
  it("never lets a member publish or schedule a draft", () => {
    const draft = page({ status: "draft" });
    const out = gateSave(draft, { ...draft, status: "published", publishAt: "2030-02-01T00:00:00Z" }, "member");
    expect(out.status).toBe("draft");
    expect(out.publishAt).toBeUndefined();
    expect(out.review?.state).toBe("requested");
  });
  it("saves a member's draft edits without asking for review", () => {
    const draft = page({ status: "draft" });
    const out = gateSave(draft, { ...draft, title: { en: "WIP", fr: "" } }, "member");
    expect(out.title).toEqual({ en: "WIP", fr: "" });
    expect(out.review).toBeUndefined();
  });
});

describe("private preview links", () => {
  it("are bound to the page and expire", () => {
    process.env.ADMIN_SECRET = "x".repeat(40);
    const t = previewToken("p1", 1);
    expect(isValidPreview("p1", t)).toBe(true);
    expect(isValidPreview("p2", t)).toBe(false);
    expect(isValidPreview("p1", "0." + t.split(".")[1])).toBe(false);
    vi.useFakeTimers(); vi.setSystemTime(Date.now() + 2 * 86400000);
    expect(isValidPreview("p1", t)).toBe(false);
    vi.useRealTimers();
  });
});
