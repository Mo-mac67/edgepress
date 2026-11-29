import { beforeEach, describe, expect, it } from "vitest";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { allowLogin } from "@/lib/login-throttle";

const req = (headers: Record<string, string> = {}) => new Request("http://localhost/api/x", { headers });
const env = process.env as Record<string, string | undefined>;

describe("rate-limit identity and owner lockout resistance", () => {
  beforeEach(() => {
    delete env.EDGEPRESS_TRUST_PROXY;
    delete env.EDGEPRESS_STORAGE;
    env.ADMIN_SECRET = "unit-test-secret-0123456789abcdefghijklmnop";
  });
  it("never returns one identity for every visitor and ignores spoofable headers without a proxy", () => {
    const a = clientIp(req({ "user-agent": "Chrome", "x-forwarded-for": "1.2.3.4" }));
    expect(a.startsWith("untrusted:")).toBe(true);
    expect(a).not.toBe(clientIp(req({ "user-agent": "Firefox" })));
  });
  it("trusts x-real-ip / rightmost-Nth x-forwarded-for only with EDGEPRESS_TRUST_PROXY, cf-connecting-ip on Cloudflare", () => {
    env.EDGEPRESS_TRUST_PROXY = "1";
    expect(clientIp(req({ "x-real-ip": "5.6.7.8" }))).toBe("5.6.7.8");
    env.EDGEPRESS_TRUST_PROXY = "2";
    expect(clientIp(req({ "x-forwarded-for": "9.9.9.9, 10.0.0.1, 10.0.0.2" }))).toBe("10.0.0.1");
    delete env.EDGEPRESS_TRUST_PROXY;
    env.EDGEPRESS_STORAGE = "d1";
    expect(clientIp(req({ "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "6.6.6.6" }))).toBe("203.0.113.7");
  });
  it("scales untrusted limits so shared browser builds are not throttled", () => {
    const key = `u:untrusted:x:${Math.random()}`;
    let n = 0;
    for (let i = 0; i < 100; i++) if (rateLimit(key, 8)) n++;
    expect(n).toBe(80);
  });
  it("a stranger flooding logins cannot lock out an owner holding a device cookie", async () => {
    const owner = { "user-agent": "OwnerBrowser/1" };
    const first = await allowLogin(req(owner));
    const cookie = first.setCookie!.split(";")[0];
    let blocked = 0;
    for (let i = 0; i < 80; i++) if (!(await allowLogin(req({ "user-agent": "Attacker" }))).allowed) blocked++;
    expect(blocked).toBeGreaterThan(0);
    for (let i = 0; i < 10; i++) expect((await allowLogin(req({ ...owner, cookie }))).allowed).toBe(true);
    expect((await allowLogin(req({ ...owner, cookie }))).allowed).toBe(false);
    const forged = "ep_dev=" + "a".repeat(24) + "." + "b".repeat(32);
    expect((await allowLogin(req({ "user-agent": "Forger", cookie: forged }))).allowed).toBe(false);
  });
});
