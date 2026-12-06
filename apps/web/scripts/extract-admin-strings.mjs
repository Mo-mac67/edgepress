// Collects the admin interface's English text (JSX text, labels, titles, placeholders, toasts and dialog text)
// into src/components/admin/ui-catalog.json. The admin translator only ever translates text that appears in this
// catalog, so site content shown inside the admin (page titles, leads, messages) is never altered.
// Run: node scripts/extract-admin-strings.mjs   (CI checks the committed file is current)
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = join(import.meta.dirname, "..", "src", "components", "admin");
const out = join(dir, "ui-catalog.json");
const strings = new Set();
const decode = (t) => t.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ");
const keep = (raw) => {
  let t = decode(raw).replace(/\s+/g, " ").trim();
  if (/[;=]|useState|\):|: Promise|^[,.:)]\s*[a-z]+:?$/.test(t)) return; // code fragments
  if (t.length < 2 || t.length > 300 || !/[A-Za-z]{2}/.test(t) || /[{}<>`]|=>|^\W+$|^[\w-]+\.(tsx?|json|png)$|^https?:|^\/|^#[0-9a-f]+$/i.test(t)) return;
  if (/^[a-z]+[A-Z]\w*$/.test(t)) return; // camelCase identifiers
  if (/^[a-z0-9_-]+$/.test(t) && !/^[a-z]+$/.test(t)) return; // ids and keys
  strings.add(t);
};
// Admin components, including sub-folders (the page editor lives in admin/editor).
const files = readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith(".tsx"));
for (const f of files) {
  const src = readFileSync(join(dir, f), "utf8");
  for (const m of src.matchAll(/>([^<>{}\n]*[A-Za-z][^<>{}\n]*)</g)) keep(m[1]);
  for (const m of src.matchAll(/\b(?:placeholder|title|label|aria-label|alt|message|confirmLabel|cancelLabel|description|hint|text|subtitle|heading|cta|help|detail)=?:?\s*["']([^"'\n]{2,300})["']/g)) keep(m[1]);
  for (const m of src.matchAll(/\b(?:toast|setError|setMsg|setStatus|setNote|alert)\(\s*"([^"\n]{2,300})"/g)) keep(m[1]);
  for (const m of src.matchAll(/\bt\(\s*"([^"\n]{2,300})"/g)) keep(m[1]);
  // Button labels in data (e.g. next-step actions); lowercase values are action ids, not text.
  for (const m of src.matchAll(/\baction:\s*"([A-Z][^"\n]{1,80})"/g)) keep(m[1]);
}
// Block names and their field labels and options (packages/core/src/types.ts: BLOCKS), shown in the page editor.
{
  const src = readFileSync(join(import.meta.dirname, "..", "..", "..", "packages", "core", "src", "types.ts"), "utf8");
  const blocks = src.slice(src.indexOf("export const BLOCKS"), src.indexOf("export const BLOCK_ORDER"));
  for (const m of blocks.matchAll(/\b(?:label|addLabel):\s*"([^"\n]{2,300})"/g)) keep(m[1]);
}
// 4.0: the built-in templates' kinds of business, descriptions and page names, shown in the template library.
{
  const src = readFileSync(join(import.meta.dirname, "..", "src", "lib", "site-templates.ts"), "utf8");
  for (const m of src.matchAll(/\b(?:category|description|title):\s*"([^"\n]{2,300})"/g)) keep(m[1]);
}
const list = [...strings].sort();
writeFileSync(out, JSON.stringify(list, null, 0).replace(/","/g, '",\n"') + "\n");
console.log(`${list.length} admin strings -> ${out}`);
