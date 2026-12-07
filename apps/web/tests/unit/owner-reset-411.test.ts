import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

beforeAll(() => {
  process.env.EDGEPRESS_STORAGE = "fs";
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "ep-reset411-"));
  process.env.ADMIN_SECRET = "owner-reset-411-test-secret-not-for-production-123";
});
afterEach(() => { delete process.env.EDGEPRESS_OWNER_RESET; });

import { completeSetup, isShortEnvPassword, setOwnerUsername, verifyCredentials } from "@/lib/admin-auth";
import { ownerResetOpen, resetOwnerPassword } from "@/lib/owner-reset";
import { readJsonDoc, writeJsonDoc } from "@/lib/storage";

const open = (token: string, minutes = 30) => { process.env.EDGEPRESS_OWNER_RESET = `${Math.floor(Date.now() / 1000) + minutes * 60}.${createHash("sha256").update(token).digest("hex")}`; };
const T = "t".repeat(43);

describe("owner password reset from the toolkit (4.1.1)", () => {
  it("sets a new password once, with the token the toolkit made", async () => {
    await completeSetup("the-forgotten-password-1");
    await setOwnerUsername("salon-owner");
    expect(await ownerResetOpen()).toBe(false); // nothing open
    open(T);
    expect(await ownerResetOpen()).toBe(true);
    expect(await resetOwnerPassword({ token: "x".repeat(43), password: "a-brand-new-password" })).toMatchObject({ ok: false, status: 403 });
    expect(await resetOwnerPassword({ token: T, password: "short" })).toMatchObject({ ok: false, status: 422 });
    const before = (await readJsonDoc<{ sessionEpoch?: number }>("admin-config.json", {})).sessionEpoch ?? 0;
    expect(await resetOwnerPassword({ token: T, password: "a-brand-new-password" })).toEqual({ ok: true, username: "salon-owner", adminPath: "admin" });
    expect(await verifyCredentials(undefined, "a-brand-new-password")).toBe("super");
    expect(await verifyCredentials(undefined, "the-forgotten-password-1")).toBeNull();
    expect((await readJsonDoc<{ sessionEpoch?: number }>("admin-config.json", {})).sessionEpoch).toBe(before + 1); // everyone signed out
    // Once only.
    expect(await ownerResetOpen()).toBe(false);
    expect(await resetOwnerPassword({ token: T, password: "another-new-password" })).toMatchObject({ ok: false, status: 409 });
    expect(await verifyCredentials(undefined, "a-brand-new-password")).toBe("super");
  });

  it("can turn two-factor sign-in off, and refuses expired or overlong resets", async () => {
    const cfg = await readJsonDoc<Record<string, unknown>>("admin-config.json", {});
    await writeJsonDoc("admin-config.json", { ...cfg, totp: { secret: "JBSWY3DPEHPK3PXP", enabled: true } });
    const t2 = "u".repeat(43);
    open(t2);
    expect((await resetOwnerPassword({ token: t2, password: "password-with-2fa-off", disable2fa: true })).ok).toBe(true);
    expect((await readJsonDoc<Record<string, unknown>>("admin-config.json", {})).totp).toBeUndefined();
    open("v".repeat(43), -1);
    expect(await ownerResetOpen()).toBe(false);
    expect(await resetOwnerPassword({ token: "v".repeat(43), password: "password-that-is-long" })).toMatchObject({ status: 404 });
    open("w".repeat(43), 24 * 60); // a day: longer than a reset may stay open
    expect(await ownerResetOpen()).toBe(false);
  });

  it("the master password works whatever is typed as the username, and a short one says why it is off", async () => {
    process.env.SUPERADMIN_PASSWORD = "platform-master-password";
    try {
      for (const name of [undefined, "", "admin", "superadmin", "salon-owner", "Mo"]) expect(await verifyCredentials(name, "platform-master-password")).toBe("super");
      expect(await verifyCredentials("admin", "platform-master-passwor")).toBeNull();
      process.env.SUPERADMIN_PASSWORD = "short-one";
      expect(await verifyCredentials(undefined, "short-one")).toBeNull(); // still off below 12 characters
      expect(isShortEnvPassword("short-one")).toBe(true);
      expect(isShortEnvPassword("short-two")).toBe(false);
      expect(isShortEnvPassword("")).toBe(false);
    } finally { delete process.env.SUPERADMIN_PASSWORD; }
  });
});
