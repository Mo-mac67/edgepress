import { describe, expect, it } from "vitest";
import { passwordChecks, passwordScore } from "@/components/admin/PasswordMeter";

describe("password meter", () => {
  it("marks each requirement as met or open", () => {
    const by = (pw: string, avoid: string[] = []) => Object.fromEntries(passwordChecks(pw, avoid).map((c) => [c.label, c.ok]));
    expect(by("short")["At least 12 characters"]).toBe(false);
    const good = by("Lantern-Maple-River-42!");
    expect(Object.values(good).every(Boolean)).toBe(true);
    expect(by("ShadanNails-2026!", ["shadan"])["No common or obvious words"]).toBe(false);
    expect(by("Passwordddd123!")["No character repeated 3+ times in a row"]).toBe(false);
  });
  it("scores weak passwords low and long passphrases high", () => {
    expect(passwordScore("").score).toBe(0);
    expect(passwordScore("abc").score).toBeLessThanOrEqual(1);
    expect(passwordScore("password1234").score).toBeLessThanOrEqual(2);
    expect(passwordScore("Lantern-Maple-River-42!").score).toBe(4);
  });
});
