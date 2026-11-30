import { createHash, pbkdf2Sync } from "node:crypto";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { describe, expect, it } from "vitest";
import { dummyVerify, hashPassword, pbkdf2Iterations, verifyPassword } from "@/lib/password";

process.env.EDGEPRESS_PBKDF2_ITERATIONS = "20000";

describe("password hashing", () => {
  it("round-trips, salts uniquely and rejects wrong passwords", async () => {
    const stored = await hashPassword("correct horse battery staple");
    expect(stored).toMatch(/^pbkdf2-sha256\$20000\$[a-f0-9]{32}\$[a-f0-9]{64}$/);
    expect(await verifyPassword("correct horse battery staple", stored)).toEqual({ ok: true, needsRehash: false });
    expect((await verifyPassword("wrong password value", stored)).ok).toBe(false);
    expect(await hashPassword("same-password-123")).not.toBe(await hashPassword("same-password-123"));
  });
  it("verifies 2.3-2.6 and pre-2.3 hashes and asks for an upgrade", async () => {
    const salt = "0123456789abcdef0123456789abcdef";
    const v2 = `pbkdf2$${salt}$${pbkdf2Sync("legacy-password-12", salt, 600000, 32, "sha256").toString("hex")}`;
    expect(await verifyPassword("legacy-password-12", v2)).toEqual({ ok: true, needsRehash: true });
    const v1 = createHash("sha256").update("old-password-1234" + "s3cret").digest("hex");
    expect(await verifyPassword("old-password-1234", v1, ["s3cret"])).toEqual({ ok: true, needsRehash: true });
    expect((await verifyPassword("old-password-1234", v1, [])).ok).toBe(false);
  });
  it("flags low-iteration hashes and rejects hostile stored values", async () => {
    const s = "ab".repeat(16);
    const low = `pbkdf2-sha256$10000$${s}$${pbkdf2Sync("pw-for-upgrade-1", Buffer.from(s, "hex"), 10000, 32, "sha256").toString("hex")}`;
    expect(pbkdf2Iterations()).toBe(20000);
    expect(await verifyPassword("pw-for-upgrade-1", low)).toEqual({ ok: true, needsRehash: true });
    for (const bad of ["", "pbkdf2-sha256$1$zz$zz", "pbkdf2-sha256$99999999999$abcdabcdabcdabcd$ff", "pbkdf2$only"]) {
      expect((await verifyPassword("whatever-password-1", bad)).ok).toBe(false);
    }
  });
  it("does not block the event loop under parallel hashing", async () => {
    process.env.EDGEPRESS_PBKDF2_ITERATIONS = "300000";
    const monitor = monitorEventLoopDelay({ resolution: 5 });
    monitor.enable();
    await Promise.all(Array.from({ length: 6 }, (_, i) => hashPassword(`parallel-password-${i}`)));
    monitor.disable();
    process.env.EDGEPRESS_PBKDF2_ITERATIONS = "20000";
    expect(monitor.max / 1e6).toBeLessThan(150);
    await expect(dummyVerify("x")).resolves.toBeUndefined();
  });
});
