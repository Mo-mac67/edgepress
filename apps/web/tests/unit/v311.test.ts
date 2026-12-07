import { describe, expect, it } from "vitest";
import catalog from "@/components/admin/ui-catalog.json";
import { ADMIN_LANGS, isRtl, translate } from "@/components/admin/i18n";

describe("3.1.1 admin languages", () => {
  it("offers twelve languages with right-to-left for Persian and Arabic", () => {
    expect(ADMIN_LANGS).toHaveLength(12);
    expect(isRtl("fa") && isRtl("ar") && !isRtl("de")).toBe(true);
  });
  it("catalog holds real interface text, not code", () => {
    const list = catalog as string[];
    expect(list.length).toBeGreaterThan(500);
    expect(list).toContain("Upload");
    expect(list.some((s) => /useState|=>|;/.test(s))).toBe(false);
  });
  it("Persian is built in; untranslated text stays English", () => {
    expect(translate("fa", "Upload")).toBe("بارگذاری");
    expect(translate("de", "Upload")).toBe("Upload");
    expect(translate("fa", "Last {n} days", { n: 7 })).toBe("۷ روز گذشته");
  });
});
