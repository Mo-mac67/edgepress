import { describe, expect, it } from "vitest";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { GUIDE_URL, HELP, HELP_UI } from "@/components/admin/help-content";

const PUBLIC = join(import.meta.dirname, "..", "..", "public");

describe("Help & guide (4.0)", () => {
  it("has the same sections in English and Persian, in the same order", () => {
    expect(HELP.fa.map((s) => [s.id, s.tab, s.video, s.icon])).toEqual(HELP.en.map((s) => [s.id, s.tab, s.video, s.icon]));
    for (const lang of ["en", "fa"] as const) {
      for (const s of HELP[lang]) {
        expect(s.title.length).toBeGreaterThan(3);
        expect(s.steps.length).toBeGreaterThanOrEqual(2);
        expect(HELP[lang].filter((x) => x.id === s.id)).toHaveLength(1);
      }
      expect(Object.values(HELP_UI[lang]).every((v) => v.length > 0)).toBe(true);
      expect(GUIDE_URL[lang]).toMatch(/^https:\/\/github\.com\/Mo-mac67\/edgepress\/blob\/main\/docs\/GUIDE(\.fa)?\.md$/);
    }
  });

  it("is written in Persian for Persian, not left in English", () => {
    for (const s of HELP.fa) expect([s.title, s.intro, ...s.steps].every((t) => /[؀-ۿ]/.test(t))).toBe(true);
  });

  it("ships every recording it plays, small enough to load quickly", () => {
    for (const lang of ["en", "fa"] as const) {
      for (const s of HELP[lang].filter((x) => x.video)) {
        for (const ext of ["mp4", "jpg"]) {
          const f = join(PUBLIC, "help", `${s.video}-${lang}.${ext}`);
          expect(existsSync(f), f).toBe(true);
          expect(statSync(f).size).toBeLessThan(ext === "mp4" ? 1_500_000 : 150_000);
        }
      }
    }
  });
});
