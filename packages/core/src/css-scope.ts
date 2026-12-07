/**
 * Scopes untrusted CSS to one element (3.8 exact sections and site cloning). Every selector is prefixed with the
 * scope, `:root`/`html`/`body` become the scope itself, `#id` selectors follow the sanitizer's `u-` id prefix,
 * keyframe names are made unique to the scope, and anything that could load code or leave the section is removed:
 * @import, @charset, @namespace, @layer statements, @page, behaviours/bindings/expressions, and url() other than
 * https, same-origin paths and images in data: URLs. `<` is escaped so the result can never close a <style> tag.
 */

const MAX_CSS = 200_000;
const SAFE_URL = /^(?:https:\/\/[^\s"'()\\]+|\/(?![/\\])[^\s"'()\\]*|data:image\/(?:png|jpe?g|gif|webp|avif|svg\+xml)[;,][^\s"'()\\]*)$/i;
const BAD_VALUE = /expression\s*\(|javascript:|vbscript:|-moz-binding|behavior\s*:|@import/i;
const BAD_PROP = new Set(["behavior", "-moz-binding", "-ms-behavior"]);

function cleanUrls(value: string): string | null {
  const out = value.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (_m, _q, u: string) => {
    const url = u.trim();
    if (!SAFE_URL.test(url)) return "none";
    return `url("${url.replace(/"/g, "%22")}")`;
  });
  // A url( that the pattern above could not read (unbalanced) is dropped with its declaration.
  if (/url\(/i.test(out.replace(/url\("[^"]*"\)/gi, ""))) return null;
  return out;
}

function cleanDeclarations(body: string, keyframes: Map<string, string>): string {
  const out: string[] = [];
  for (const raw of splitTop(body, ";")) {
    const i = raw.indexOf(":");
    if (i < 0) continue;
    const prop = raw.slice(0, i).trim().toLowerCase();
    let value = raw.slice(i + 1).trim();
    if (!/^(--[\w-]+|-?[a-z][a-z-]*)$/.test(prop) || BAD_PROP.has(prop) || !value || BAD_VALUE.test(value)) continue;
    const cleaned = cleanUrls(value);
    if (cleaned === null) continue;
    value = cleaned;
    if ((prop === "animation" || prop === "animation-name") && keyframes.size) {
      value = value.replace(/[A-Za-z_][\w-]*/g, (w) => keyframes.get(w) ?? w);
    }
    out.push(`${prop}:${value}`);
  }
  return out.join(";");
}

/** Splits on `sep` outside parentheses and quotes. */
function splitTop(s: string, sep: string): string[] {
  const parts: string[] = [];
  let depth = 0, quote = "", cur = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) { cur += c; if (c === quote && s[i - 1] !== "\\") quote = ""; continue; }
    if (c === '"' || c === "'") { quote = c; cur += c; continue; }
    if (c === "(" || c === "[") depth++;
    else if ((c === ")" || c === "]") && depth > 0) depth--;
    if (c === sep && depth === 0) { parts.push(cur); cur = ""; continue; }
    cur += c;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

function scopeSelector(sel: string, scope: string): string | null {
  const s = sel.trim().replace(/#([A-Za-z_][\w-]*)/g, "#u-$1");
  if (!s || /[{}@<;]/.test(s)) return null;
  // The scope stands in for the document: `html body .x` → `scope .x`, `:root` → `scope`.
  const rooted = s.replace(/^(?::root|html)(?=[\s>.:[#]|$)\s*>?\s*/i, "").replace(/^body(?=[\s>.:[#]|$)\s*>?\s*/i, "");
  if (rooted !== s) return rooted ? `${scope} ${rooted}` : scope;
  return `${scope} ${s}`;
}

interface Rule { prelude: string; body: string }

/** Reads the top-level rules of a stylesheet: `prelude { body }` pairs and `@statement;` lines. */
function readRules(css: string): (Rule | { statement: string })[] {
  const rules: (Rule | { statement: string })[] = [];
  let i = 0;
  while (i < css.length) {
    while (i < css.length && /\s/.test(css[i])) i++;
    if (i >= css.length) break;
    let j = i, quote = "", depthParen = 0;
    // Prelude up to `{` or `;` (statement).
    while (j < css.length) {
      const c = css[j];
      if (quote) { if (c === quote && css[j - 1] !== "\\") quote = ""; j++; continue; }
      if (c === '"' || c === "'") { quote = c; j++; continue; }
      if (c === "(") depthParen++;
      else if (c === ")" && depthParen > 0) depthParen--;
      else if (depthParen === 0 && (c === "{" || c === ";" || c === "}")) break;
      j++;
    }
    const prelude = css.slice(i, j).trim();
    if (j >= css.length) break;
    if (css[j] === ";" || css[j] === "}") { if (css[j] === ";" && prelude) rules.push({ statement: prelude }); i = j + 1; continue; }
    // Body up to the matching `}`.
    let k = j + 1, depth = 1; quote = "";
    while (k < css.length && depth > 0) {
      const c = css[k];
      if (quote) { if (c === quote && css[k - 1] !== "\\") quote = ""; k++; continue; }
      if (c === '"' || c === "'") quote = c;
      else if (c === "{") depth++;
      else if (c === "}") depth--;
      k++;
    }
    rules.push({ prelude, body: css.slice(j + 1, depth === 0 ? k - 1 : k) });
    i = k;
  }
  return rules;
}

function scopeRules(css: string, scope: string, keyframes: Map<string, string>, depth: number): string {
  const out: string[] = [];
  for (const r of readRules(css)) {
    if ("statement" in r) continue; // @import, @charset, @namespace, @layer a, b; …
    const at = /^@([\w-]+)/.exec(r.prelude)?.[1]?.toLowerCase();
    if (at) {
      if ((at === "media" || at === "supports" || at === "container" || at === "layer") && depth < 3) {
        const inner = scopeRules(r.body, scope, keyframes, depth + 1);
        if (inner) out.push(`${r.prelude}{${inner}}`);
      } else if ((at === "keyframes" || at === "-webkit-keyframes") && depth < 3) {
        const name = r.prelude.split(/\s+/)[1] ?? "";
        const renamed = keyframes.get(name);
        if (!renamed) continue;
        const frames = readRules(r.body).flatMap((f) => ("statement" in f || !/^[\d.%,\sa-z]+$/i.test(f.prelude) ? [] : [`${f.prelude}{${cleanDeclarations(f.body, new Map())}}`]));
        out.push(`@keyframes ${renamed}{${frames.join("")}}`);
      } else if (at === "font-face") {
        const body = cleanDeclarations(r.body, new Map());
        if (/src\s*:/.test(body)) out.push(`@font-face{${body}}`);
      }
      continue; // @page, @property, @counter-style, unknown: dropped
    }
    const selectors = splitTop(r.prelude, ",").map((s) => scopeSelector(s, scope)).filter((s): s is string => !!s);
    const body = cleanDeclarations(r.body, keyframes);
    if (selectors.length && body) out.push(`${selectors.join(",")}{${body}}`);
  }
  return out.join("");
}

/**
 * Returns `css` with every rule confined to `scope` (a selector such as `[data-ep-sec="abc"]`). `id` makes keyframe
 * names unique per section. Comments are removed. Oversized input is cut at MAX_CSS characters.
 */
export function scopeCss(css: string, scope: string, id = "s"): string {
  const src = String(css ?? "").slice(0, MAX_CSS).replace(/\/\*[\s\S]*?(\*\/|$)/g, "").replace(/<\/?(style|script)[^>]*>/gi, "");
  const keyframes = new Map<string, string>();
  for (const m of src.matchAll(/@(?:-webkit-)?keyframes\s+([A-Za-z_][\w-]*)/g)) keyframes.set(m[1], `${id.replace(/[^\w-]/g, "")}-${m[1]}`);
  return scopeRules(src, scope, keyframes, 0).replace(/</g, "\\3c ");
}
