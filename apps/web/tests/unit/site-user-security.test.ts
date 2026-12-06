import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  adminSetUserPassword,
  createResetToken,
  passwordResetUrl,
  registerUser,
  resetPasswordWithToken,
} from "@/lib/user-auth";

vi.mock("next/headers", () => ({ cookies: vi.fn() }));

describe("site user password security", () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "edgepress-auth-test-"));
    vi.stubEnv("EDGEPRESS_STORAGE", "fs");
    vi.stubEnv("DATA_DIR", directory);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(directory, { recursive: true, force: true });
  });

  async function makeAccount() {
    const result = await registerUser({
      name: "Example customer",
      email: "customer@example.com",
      password: "Example account password",
      role: "customer",
    });
    if (!result.user) throw new Error("Fixture account was not created");
    return result.user;
  }

  it("atomically consumes a reset token and never returns internal hashes", async () => {
    const account = await makeAccount();
    const issued = await createResetToken(account.email);
    if (!issued) throw new Error("Fixture reset link was not created");
    expect(issued.user).not.toHaveProperty("passwordReset");
    expect(issued.user).not.toHaveProperty("passwordHash");

    const results = await Promise.all([
      resetPasswordWithToken(issued.token, "First replacement password"),
      resetPasswordWithToken(issued.token, "Second replacement password"),
    ]);
    expect(results.filter(Boolean)).toEqual([account]);
    expect(await resetPasswordWithToken(issued.token, "Third replacement password")).toBeNull();
  });

  it("applies the password minimum to resets and revokes reset links on a password change", async () => {
    const account = await makeAccount();
    const issued = await createResetToken(account.email);
    if (!issued) throw new Error("Fixture reset link was not created");

    expect(await resetPasswordWithToken(issued.token, "short")).toBeNull();
    expect(await adminSetUserPassword(account.id, "short")).toBe(false);
    expect(await adminSetUserPassword(account.id, "Temporary replacement password")).toBe(true);
    expect(await resetPasswordWithToken(issued.token, "Another replacement password")).toBeNull();
  });

  it("constructs reset links from the configured origin", () => {
    vi.stubEnv("SITE_URL", "");
    expect(passwordResetUrl("https://unconfigured.example.com", "en")).toBeNull();
    vi.stubEnv("SITE_URL", "https://cms.example.com");
    expect(passwordResetUrl("https://unconfigured.example.com", "fr")?.href).toBe("https://cms.example.com/fr/account/reset");
  });
});
