/**
 * Latin slugs from Persian and Arabic names (3.8: ZIP templates and cloned sites often have file names such as
 * "درباره-ما.html"). A simple letter map, readable rather than scholarly: "درباره ما" → "darbareh-ma".
 */
const MAP: Record<string, string> = {
  "ا": "a", "آ": "a", "أ": "a", "إ": "e", "ء": "", "ئ": "y", "ؤ": "o", "ب": "b", "پ": "p", "ت": "t", "ث": "s", "ج": "j", "چ": "ch",
  "ح": "h", "خ": "kh", "د": "d", "ذ": "z", "ر": "r", "ز": "z", "ژ": "zh", "س": "s", "ش": "sh", "ص": "s", "ض": "z", "ط": "t",
  "ظ": "z", "ع": "", "غ": "gh", "ف": "f", "ق": "gh", "ک": "k", "ك": "k", "گ": "g", "ل": "l", "م": "m", "ن": "n", "و": "o",
  "ه": "h", "ة": "h", "ی": "i", "ي": "i", "ى": "a", "‌": "-",
  "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4", "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
};

/** Lower-case Latin slug (a-z, 0-9, dashes), at most `max` characters; "" when nothing readable is left. */
export function slugify(input: string, max = 80): string {
  const latin = [...String(input ?? "").normalize("NFKD").replace(/[\u064B-\u065F\u0670]/g, "")].map((c) => MAP[c] ?? c).join("");
  return latin.toLowerCase().replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, max).replace(/-+$/, "");
}
