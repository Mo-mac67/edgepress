/**
 * 4.0: the amounts a gift card block offers (pure; used by the block, its checkout and tests).
 * "25, 50, 100" → [2500, 5000, 10000] in minor units (a list separated by commas or spaces; decimals with a dot;
 * Persian digits read too). The range for "any amount" is clamped to 5–1000.
 */
const latin = (s: string) => s.replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/٫/g, ".");
const units = (v: unknown) => Math.round(Number(latin(String(v ?? "")).trim()) * 100);
const ok = (n: number) => Number.isSafeInteger(n) && n >= 500 && n <= 100_000;

export function giftAmounts(d: { amounts?: unknown; min?: unknown; max?: unknown }): { fixed: number[]; min: number; max: number } {
  const fixed = [...new Set(latin(String(d.amounts ?? "")).split(/[\s,;|،]+/).filter(Boolean).map(units).filter(ok))].sort((a, b) => a - b).slice(0, 8);
  const min = ok(units(d.min)) ? units(d.min) : 1000;
  const max = ok(units(d.max)) ? Math.max(min, units(d.max)) : 50_000;
  return { fixed, min, max };
}

/** Money in the visitor's language, written the way the currency's home writes it ("$50" for USD in English). */
export function formatGiftMoney(minor: number, currency: string, lang: string): string {
  const cur = currency.toUpperCase();
  const loc = lang === "fa" ? "fa-IR" : lang === "fr" ? (cur === "EUR" ? "fr-FR" : "fr-CA") : ({ USD: "en-US", CAD: "en-CA", EUR: "en-IE", GBP: "en-GB" } as Record<string, string>)[cur] ?? "en-US";
  try { return new Intl.NumberFormat(loc, { style: "currency", currency: cur, maximumFractionDigits: minor % 100 ? 2 : 0 }).format(minor / 100); }
  catch { return `${(minor / 100).toFixed(2)} ${cur}`; }
}
