/**
 * Website template (ZIP) → EdgePress pages. Runs in the admin's browser, so a large template never meets the
 * server's per-request CPU limit; the server only stores files and pages (see /api/admin/import-template).
 *
 * - Every .html file becomes a draft HTML page that keeps its own design (rendered isolated, as today).
 * - Images and video go to the Media library; stylesheets, fonts and SVG are stored once each and linked
 *   (so ten pages share one copy), with the paths inside them rewritten.
 * - Links between the template's pages point at the new pages; links to anything else are left as they are.
 * - Server code (PHP and the like) cannot run on EdgePress, and scripts do not run in imported pages: both are
 *   listed in the report instead of silently dropped.
 */
import { readZip } from "./zip-read";
import { slugify as latinSlug } from "@edgepress/core/translit";

export type TemplateKind = "page" | "media" | "style" | "font" | "svg";
export type TemplateFile = { path: string; kind: TemplateKind; bytes: Uint8Array };
/** `home`: the template's own index.html (it becomes the working copy of the home page). `description`: its
 *  meta description (the page's SEO text). `forms`: forms found in it, rebuilt as EdgePress forms. */
export type TemplatePage = { path: string; title: string; slug: string; home?: boolean; description?: string; forms?: TemplateForm[] };
export type TemplateField = { key: string; label: string; type: "text" | "email" | "tel" | "textarea" | "number" | "select" | "checkbox" | "file"; required?: boolean; placeholder?: string; options?: string[] };
export type TemplateForm = { name: string; fields: TemplateField[]; submitLabel: string };
export type TemplateNote = { path: string; reason: string };
export type TemplatePlan = {
  name: string;
  pages: TemplatePage[];
  /** Upload order: media and fonts and SVG first, stylesheets after (they point at those). */
  assets: TemplateFile[];
  skipped: TemplateNote[];
  files: Map<string, Uint8Array>;
};

const EXT = (p: string) => (/\.([a-z0-9]+)$/i.exec(p)?.[1] ?? "").toLowerCase();
const MEDIA_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "mp4", "webm", "mp3", "ogg", "wav"]);
const FONT_EXT = new Set(["woff2", "woff", "ttf", "otf"]);
const SERVER_EXT = new Set(["php", "phtml", "asp", "aspx", "jsp", "py", "rb", "pl", "cgi", "sh", "cfm"]);
const IGNORED = /(^|\/)(__MACOSX|\.git|node_modules)(\/|$)|(^|\/)\.[^/]*$|(^|\/)(Thumbs\.db|desktop\.ini)$/i;
export const TEMPLATE_LIMITS = { pages: 100, pageBytes: 1_500_000, assets: 600, styleBytes: 2_000_000, fontBytes: 3_000_000, svgBytes: 1_000_000, mediaBytes: 25 * 1024 * 1024 };

const decoder = (b: Uint8Array) => {
  const utf8 = new TextDecoder("utf-8").decode(b);
  return (utf8.match(/�/g)?.length ?? 0) > 8 ? new TextDecoder("windows-1252").decode(b) : utf8;
};
const slugify = (s: string) => latinSlug(s, 80);
const decodeEntities = (s: string) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, " ");
const textOf = (html: string, tag: string) => {
  const m = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "i").exec(html);
  return m ? decodeEntities(m[1].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim() : "";
};

/** Joins a reference to the folder of the file that holds it ("css/site.css" + "../img/a.png" → "img/a.png"). */
export function resolveRef(from: string, ref: string): string | null {
  const parts = from.split("/").slice(0, -1);
  for (const seg of ref.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") { if (!parts.length) return null; parts.pop(); } else parts.push(seg);
  }
  return parts.join("/");
}
/** A reference into the template itself (not a full URL, data, mail, phone or in-page anchor). */
const isLocalRef = (ref: string) => !!ref && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref) && !ref.startsWith("/") && !ref.startsWith("{{") && !ref.startsWith("__EP_");
const splitRef = (ref: string) => { const m = /^([^?#]*)([?#].*)?$/.exec(ref)!; let path = m[1]; try { path = decodeURIComponent(path); } catch { /* keep as written */ } return { path, rest: m[2] ?? "" }; };

/** Reads the ZIP and sorts its files. Nothing is uploaded or created. */
export async function planTemplate(zip: Uint8Array, fileName = "template.zip"): Promise<TemplatePlan> {
  const raw = await readZip(zip);
  // A ZIP of a folder: drop the folder name so "site/index.html" is the home page.
  const names = [...raw.keys()].filter((p) => !IGNORED.test(p));
  const first = names[0]?.split("/")[0];
  const common = names.length > 0 && names.every((p) => p.includes("/") && p.split("/")[0] === first) ? `${first}/` : "";
  const files = new Map<string, Uint8Array>();
  for (const p of names) files.set(p.slice(common.length), raw.get(p)!);

  const pages: TemplatePage[] = [];
  const assets: TemplateFile[] = [];
  const skipped: TemplateNote[] = [];
  const styles: TemplateFile[] = [];
  const slugs = new Set<string>();
  let scripts = 0;
  for (const [path, bytes] of [...files].sort(([a], [b]) => (a === "index.html" ? -1 : b === "index.html" ? 1 : a.localeCompare(b)))) {
    const ext = EXT(path);
    if (ext === "html" || ext === "htm") {
      if (pages.length >= TEMPLATE_LIMITS.pages) { skipped.push({ path, reason: `more than ${TEMPLATE_LIMITS.pages} pages in one template` }); continue; }
      if (bytes.byteLength > TEMPLATE_LIMITS.pageBytes) { skipped.push({ path, reason: "page larger than 1.5 MB" }); continue; }
      const html = decoder(bytes);
      const base = path.replace(/\.html?$/i, "").replace(/(^|\/)index$/i, "");
      const home = /^index\.html?$/i.test(path);
      const fallback = home ? "home" : `page-${pages.length + 1}`;
      let slug = slugify(base.replace(/\//g, "-")) || fallback;
      for (let n = 2; slugs.has(slug); n++) slug = `${slugify(base.replace(/\//g, "-")) || fallback}-${n}`;
      slugs.add(slug);
      const title = textOf(html, "title") || textOf(html, "h1") || path.split("/").pop()!.replace(/\.html?$/i, "").replace(/[-_]+/g, " ");
      const description = decodeEntities(/<meta\b[^>]*\bname\s*=\s*["']description["'][^>]*>/i.exec(html)?.[0].match(/\bcontent\s*=\s*("([^"]*)"|'([^']*)')/i)?.slice(2, 4).find((x) => x !== undefined) ?? "").trim().slice(0, 300);
      const forms = readForms(html);
      pages.push({ path, title: title.slice(0, 120), slug, ...(home ? { home } : {}), ...(description ? { description } : {}), ...(forms.length ? { forms } : {}) });
    } else if (MEDIA_EXT.has(ext)) {
      if (bytes.byteLength > TEMPLATE_LIMITS.mediaBytes) skipped.push({ path, reason: "file larger than 25 MB" });
      else assets.push({ path, kind: "media", bytes });
    } else if (FONT_EXT.has(ext)) {
      if (bytes.byteLength > TEMPLATE_LIMITS.fontBytes) skipped.push({ path, reason: "font larger than 3 MB" });
      else assets.push({ path, kind: "font", bytes });
    } else if (ext === "svg") {
      if (bytes.byteLength > TEMPLATE_LIMITS.svgBytes) skipped.push({ path, reason: "SVG larger than 1 MB" });
      else assets.push({ path, kind: "svg", bytes });
    } else if (ext === "css") {
      if (bytes.byteLength > TEMPLATE_LIMITS.styleBytes) skipped.push({ path, reason: "stylesheet larger than 2 MB" });
      else styles.push({ path, kind: "style", bytes });
    } else if (ext === "js" || ext === "mjs") {
      scripts++;
      skipped.push({ path, reason: "JavaScript does not run in imported pages (sliders, menus and forms that need it stay static)" });
    } else if (SERVER_EXT.has(ext)) {
      skipped.push({ path, reason: "server code cannot run on EdgePress: rebuild this part with EdgePress blocks or forms" });
    } else if (ext === "pdf") {
      skipped.push({ path, reason: "PDF: upload it in Media and link to it" });
    } else if (ext === "eot") {
      // Old Internet Explorer font format: never needed next to woff/woff2.
    } else if (!["map", "md", "txt", "json", "xml", "ico", "scss", "less", "lock", "yml", "yaml", "psd", "ai", "sketch", "fig"].includes(ext)) {
      skipped.push({ path, reason: "file type not used by web pages" });
    }
  }
  void scripts;
  if (assets.length + styles.length > TEMPLATE_LIMITS.assets) throw new Error(`The template has more than ${TEMPLATE_LIMITS.assets} files to upload`);
  if (!pages.length) throw new Error("No .html pages found in the ZIP. A WordPress theme (PHP) cannot be imported this way: use From WordPress or Import whole site instead.");
  // Stylesheets that import others go after them.
  const ordered = orderStyles(styles, files);
  return { name: fileName.replace(/\.zip$/i, "").slice(0, 60), pages, assets: [...assets, ...ordered], skipped, files };
}

/** Visible label of a field: <label for=id>, a wrapping <label>, aria-label, placeholder or its name. */
function fieldLabel(html: string, tag: string, attrs: string): string {
  const get = (n: string) => new RegExp(`\\s${n}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(attrs)?.slice(2, 4).find((x) => x !== undefined);
  const id = get("id");
  const byFor = id ? new RegExp(`<label\\b[^>]*\\sfor\\s*=\\s*["']${id.replace(/[^\w-]/g, "")}["'][^>]*>([\\s\\S]*?)</label>`, "i").exec(html)?.[1] : undefined;
  const text = (s?: string) => decodeEntities((s ?? "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").replace(/\*$/, "").trim();
  return text(byFor) || text(get("aria-label")) || text(get("placeholder")) || (get("name") ?? tag).replace(/[-_]+/g, " ").slice(0, 60);
}

/**
 * Forms of a page, as EdgePress form definitions: inputs, text areas and selects with their labels. Sign-in,
 * password and payment forms are not rebuilt (EdgePress never recreates those as working forms).
 */
export function readForms(html: string): TemplateForm[] {
  const out: TemplateForm[] = [];
  for (const m of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
    const body = m[2];
    if (/type\s*=\s*["']?password|autocomplete\s*=\s*["']?(cc-|current-password)|name\s*=\s*["']?(card|cvv|cvc)/i.test(body)) { out.push({ name: "", fields: [], submitLabel: "" }); continue; }
    const fields: TemplateField[] = [];
    const keys = new Set<string>();
    const radios = new Map<string, TemplateField>();
    for (const f of body.matchAll(/<input\b([^>]*)>|<(textarea|select)\b([^>]*)>([\s\S]*?)<\/\2>/gi)) {
      const tag = (f[2] ?? "input").toLowerCase(), attrs = f[1] ?? f[3] ?? "";
      const inner = f[4];
      const type = (/\stype\s*=\s*["']?([a-z-]+)/i.exec(attrs)?.[1] ?? (tag === "input" ? "text" : tag)).toLowerCase();
      if (["submit", "button", "reset", "hidden", "image", "range", "color"].includes(type)) continue;
      const rawName = /\sname\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1] ?? "";
      // A group of radio buttons becomes one choice list.
      if (type === "radio") {
        const value = /\svalue\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs)?.slice(2, 5).find((x) => x !== undefined) ?? fieldLabel(body, tag, attrs);
        const group = radios.get(rawName);
        if (group) { group.options = [...(group.options ?? []), decodeEntities(value)].slice(0, 50); continue; }
        let key = rawName.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || `choice_${fields.length + 1}`;
        while (keys.has(key)) key = `${key}_2`;
        keys.add(key);
        const field: TemplateField = { key, label: rawName.replace(/[-_]+/g, " ") || "Choice", type: "select", options: [decodeEntities(value)], ...(/\srequired\b/i.test(attrs) ? { required: true } : {}) };
        radios.set(rawName, field);
        fields.push(field);
        continue;
      }
      let key = (rawName || fieldLabel(body, tag, attrs)).toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || `field_${fields.length + 1}`;
      while (keys.has(key)) key = `${key}_2`;
      keys.add(key);
      const kind: TemplateField["type"] = tag === "textarea" ? "textarea" : tag === "select" ? "select" : type === "email" ? "email" : type === "tel" ? "tel" : type === "number" ? "number" : type === "checkbox" ? "checkbox" : type === "file" ? "file" : "text";
      const options = kind === "select" ? [...(inner ?? "").matchAll(/<option\b[^>]*>([\s\S]*?)<\/option>/gi)].map((o) => decodeEntities(o[1].replace(/<[^>]+>/g, "")).trim()).filter(Boolean).slice(0, 50) : undefined;
      const placeholder = /\splaceholder\s*=\s*("([^"]*)"|'([^']*)')/i.exec(attrs)?.slice(2, 4).find((x) => x !== undefined);
      fields.push({ key, label: fieldLabel(body, tag, attrs), type: kind, ...(/\srequired\b/i.test(attrs) ? { required: true } : {}), ...(placeholder ? { placeholder: decodeEntities(placeholder).slice(0, 120) } : {}), ...(options?.length ? { options } : {}) });
      if (fields.length >= 30) break;
    }
    const submit = /<button\b[^>]*>([\s\S]*?)<\/button>/i.exec(body)?.[1] ?? /<input\b[^>]*type\s*=\s*["']?submit[^>]*value\s*=\s*["']([^"']*)/i.exec(body)?.[1] ?? "";
    const label = decodeEntities(submit.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim().slice(0, 40);
    out.push({ name: "", fields, submitLabel: label || "Send" });
  }
  return out;
}

function orderStyles(styles: TemplateFile[], files: Map<string, Uint8Array>): TemplateFile[] {
  const byPath = new Map(styles.map((s) => [s.path, s]));
  const out: TemplateFile[] = [];
  const seen = new Set<string>();
  const visit = (s: TemplateFile, depth: number) => {
    if (seen.has(s.path) || depth > 8) return;
    seen.add(s.path);
    for (const m of decoder(files.get(s.path)!).matchAll(/@import\s+(?:url\(\s*)?["']?([^"')\s;]+)/gi)) {
      const dep = isLocalRef(m[1]) ? byPath.get(resolveRef(s.path, splitRef(m[1]).path) ?? "") : undefined;
      if (dep) visit(dep, depth + 1);
    }
    out.push(s);
  };
  for (const s of styles) visit(s, 0);
  return out;
}

/** CSS with every url() and @import that points into the template rewritten to its stored copy. */
export function rewriteCss(css: string, from: string, urls: Map<string, string>, notes: TemplateNote[]): string {
  const swap = (ref: string) => {
    if (!isLocalRef(ref)) return null;
    const { path, rest } = splitRef(ref);
    const target = resolveRef(from, path);
    const url = target ? urls.get(target) : undefined;
    if (!url) { notes.push({ path: from, reason: `missing file ${ref}` }); return null; }
    return url + rest.replace(/^\?[^#]*/, "");
  };
  return css
    .replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (all, q: string, ref: string) => { const u = swap(ref.trim()); return u ? `url(${q || '"'}${u}${q || '"'})` : all; })
    .replace(/@import\s+(["'])([^"']+)\1/gi, (all, q: string, ref: string) => { const u = swap(ref); return u ? `@import ${q}${u}${q}` : all; });
}

const ATTRS = /(\s(?:src|href|poster|data-src|data-bg|data-background|data-image|action)\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;

/** The page's HTML with links and files pointing at their new homes. */
export function buildPageHtml(plan: TemplatePlan, page: TemplatePage, urls: Map<string, string>, notes: TemplateNote[]): string {
  let html = decoder(plan.files.get(page.path)!);
  const pageIndex = new Map(plan.pages.map((p, i) => [p.path, i]));
  const pageRef = (target: string) => pageIndex.get(target) ?? pageIndex.get(`${target.replace(/\/$/, "")}/index.html`) ?? pageIndex.get(`${target}.html`) ?? (target === "" ? pageIndex.get("index.html") : undefined);
  let removedScripts = 0;
  // Scripts do not run in imported pages; a reference to a file that was not imported would only 404.
  html = html.replace(/<script\b[^>]*\ssrc\s*=\s*["']?([^"'\s>]+)["']?[^>]*>\s*<\/script>/gi, (all, src: string) => (isLocalRef(src) ? (removedScripts++, "") : all));
  if (removedScripts) notes.push({ path: page.path, reason: `${removedScripts} script file(s) left out: scripts do not run in imported pages` });
  // Forms post to EdgePress forms (created with the pages; __EP_FORM_<page>_<n>__ is filled in by the server).
  // Sign-in and payment forms stay on the page but do nothing.
  let formIndex = 0;
  const pageNo = plan.pages.indexOf(page);
  html = html.replace(/<form\b([^>]*)>/gi, (_all, attrs: string) => {
    const def = page.forms?.[formIndex];
    const n = formIndex++;
    const rest = attrs.replace(/\s(action|method|enctype|onsubmit|target)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
    if (!def || !def.fields.length) { notes.push({ path: page.path, reason: "a sign-in or payment form is shown but does not work (EdgePress never recreates those)" }); return `<form${rest} action="#">`; }
    const files = def.fields.some((f) => f.type === "file");
    return `<form${rest} action="__EP_FORM_${pageNo}_${n}__" method="post"${files ? ' enctype="multipart/form-data"' : ""}>`;
  });
  html = html.replace(ATTRS, (all, lead: string, a?: string, b?: string, c?: string) => {
    const ref = (a ?? b ?? c ?? "").trim();
    if (!isLocalRef(ref)) return all;
    const { path, rest } = splitRef(ref);
    const target = resolveRef(page.path, path);
    if (target === null) return all;
    const linked = pageRef(target);
    if (linked !== undefined) return `${lead}"__EP_PAGE_${linked}__${rest.replace(/^\?[^#]*/, "")}"`;
    const url = urls.get(target);
    if (url) return `${lead}"${url}"`;
    notes.push({ path: page.path, reason: `missing file ${ref}` });
    return all;
  });
  // srcset="a.jpg 1x, b.jpg 2x"
  html = html.replace(/(\ssrcset\s*=\s*)(["'])([^"']*)\2/gi, (_all, lead: string, q: string, list: string) =>
    `${lead}${q}${list.split(",").map((part) => {
      const [ref, ...size] = part.trim().split(/\s+/);
      const target = isLocalRef(ref) ? resolveRef(page.path, splitRef(ref).path) : null;
      const url = target ? urls.get(target) : undefined;
      return [url ?? ref, ...size].join(" ");
    }).join(", ")}${q}`);
  // Inline styles and <style> blocks.
  html = html.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_all, open: string, css: string, close: string) => open + rewriteCss(css, page.path, urls, notes) + close);
  html = html.replace(/(\sstyle\s*=\s*)(?:"([^"]*url\([^"]*)"|'([^']*url\([^']*)')/gi, (_all, lead: string, dq?: string, sq?: string) => {
    const css = rewriteCss((dq ?? sq ?? "").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'"), page.path, urls, notes);
    // Quotes inside the value must differ from the attribute's own.
    return dq !== undefined ? `${lead}"${css.replace(/"/g, "'")}"` : `${lead}'${css.replace(/'/g, '"')}'`;
  });
  // A fragment becomes a document, so its own CSS applies and stays isolated from the site's.
  if (!/<html[\s>]|<!doctype/i.test(html)) html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${page.title}</title></head><body>${html}</body></html>`;
  return html;
}

/** Content-addressed name for a stored file (same file, same name: uploading again is harmless). */
export async function assetName(bytes: Uint8Array, ext: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  return `${[...hash.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("")}.${ext}`;
}
export const extOf = EXT;
export const textOfBytes = decoder;
