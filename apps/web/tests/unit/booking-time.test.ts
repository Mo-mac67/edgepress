import { describe, expect, it } from "vitest";
import { wallTimeExists } from "@/lib/booking-store";

describe("booking wall times across daylight saving", () => {
  it("rejects the hour skipped when clocks spring forward and accepts normal times", () => {
    expect(wallTimeExists("America/Toronto", "2026-03-08", "02:30")).toBe(false);
    expect(wallTimeExists("America/Toronto", "2026-03-08", "03:30")).toBe(true);
    expect(wallTimeExists("America/Toronto", "2026-11-01", "01:30")).toBe(true); // repeated hour exists
    expect(wallTimeExists("Europe/London", "2026-03-29", "01:30")).toBe(false);
    expect(wallTimeExists("UTC", "2026-03-08", "02:30")).toBe(true);
    expect(wallTimeExists("Asia/Tehran", "2026-06-01", "09:00")).toBe(true);
  });
});
