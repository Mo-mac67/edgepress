import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ ok: true, match: true, totp: false, code: "" }));
vi.mock("@/lib/rate-limit", () => ({ clientIp: () => "ip", rateLimitDurable: async () => state.ok }));
vi.mock("@/lib/admin-auth", () => ({
  confirmOwner: async (pw: string, code?: string) => pw === "right" && (!state.totp || code === "123456"),
  isTotpEnabled: async () => state.totp,
}));

import { requireReauth } from "@/lib/reauth";

const req = (h: Record<string, string> = {}) => new Request("https://x.test/a", { method: "POST", headers: h });

describe("requireReauth", () => {
  it("asks for the password when none is sent", async () => {
    const r = await requireReauth(req());
    expect(r?.status).toBe(401);
    expect((await r!.json()).reauth).toBe(true);
  });
  it("accepts the right password", async () => {
    expect(await requireReauth(req({ "x-edgepress-password": "right" }))).toBeNull();
  });
  it("rejects a wrong password", async () => {
    expect((await requireReauth(req({ "x-edgepress-password": "wrong" })))?.status).toBe(401);
  });
  it("needs the code when two-factor is on", async () => {
    state.totp = true;
    expect((await requireReauth(req({ "x-edgepress-password": "right" })))?.status).toBe(401);
    expect(await requireReauth(req({ "x-edgepress-password": "right", "x-edgepress-code": "123456" }))).toBeNull();
    state.totp = false;
  });
  it("rate limits attempts", async () => {
    state.ok = false;
    expect((await requireReauth(req({ "x-edgepress-password": "right" })))?.status).toBe(429);
    state.ok = true;
  });
});
