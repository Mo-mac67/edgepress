/**
 * Structural check of a clone plan (3.8): is every piece of the source page's text somewhere in the new page,
 * and is every picture used? Done before anything is written, and shown in the job's report.
 */
import type { PagePlan } from "./plan";
import type { Capture } from "./types";

const norm = (s: string) => s.toLowerCase().normalize("NFKC").replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/[\s‌]+/g, " ").trim();

function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) strings(v, out);
  else if (value && typeof value === "object") for (const v of Object.values(value)) strings(v, out);
  return out;
}

export interface Verification { textCoverage: number; missingText: string[]; imageCoverage: number; missingImages: string[] }

export function verifyPage(cap: Capture, page: PagePlan): Verification {
  const haystack = norm(strings(page.blocks).join(" \n "));
  const source = new Set<string>();
  for (const s of cap.sections) {
    for (const h of s.headings) source.add(h.text);
    for (const t of s.texts) source.add(t);
    for (const f of s.faq) { source.add(f.q); source.add(f.a); }
  }
  const pieces = [...source].map((t) => t.trim()).filter((t) => t.length >= 3);
  const missingText = pieces.filter((t) => !haystack.includes(norm(t)));
  const images = new Set(cap.sections.flatMap((s) => [...s.images.map((i) => i.src), ...s.items.map((i) => i.img?.src ?? "")]).filter(Boolean));
  const raw = strings(page.blocks).join(" ");
  const missingImages = [...images].filter((u) => !raw.includes(u));
  return {
    textCoverage: pieces.length ? Math.round((1 - missingText.length / pieces.length) * 100) / 100 : 1,
    missingText: missingText.slice(0, 50),
    imageCoverage: images.size ? Math.round((1 - missingImages.length / images.size) * 100) / 100 : 1,
    missingImages: missingImages.slice(0, 50),
  };
}
