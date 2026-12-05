import { describe, expect, it } from "vitest";
import { slugify } from "@edgepress/core/translit";

describe("Latin slugs from Persian and Arabic", () => {
  it("transliterates letters, digits and the zero-width joiner", () => {
    expect(slugify("درباره ما")).toBe("drbarh-ma"); // letters only: Persian writes no short vowels
    expect(slugify("خدمات‌ما")).toBe("khdmat-ma");
    expect(slugify("۱۴۰۵")).toBe("1405");
    expect(slugify("Café Déjà vu")).toBe("cafe-deja-vu");
    expect(slugify("!!!")).toBe("");
    expect(slugify("a".repeat(100), 10)).toBe("aaaaaaaaaa");
  });
});
