/**
 * 3.9: a ready-made website template (a ZIP of HTML, CSS, pictures and fonts) read like a site to clone, so the
 * clone review and apply steps can turn its look into the site's design and its pages into drafts.
 *
 * Browser only. Each page is laid out in a hidden frame with scripting switched off (sandbox without
 * allow-scripts): the template's own code never runs, not even inline handlers. Its files are served to the frame
 * from memory (blob: addresses); the capture script then reads the laid-out page from the admin's side, and those
 * addresses are renamed to stable ones under a made-up origin ("https://<name>.template/…") that the clone plan
 * treats as the source site, with the files' bytes alongside (nothing is uploaded until the owner applies).
 */
import { CAPTURE_SCRIPT } from "./capture-script.generated";
import { buildPageHtml, extOf, planTemplate, rewriteCss, textOfBytes, type TemplateNote } from "../template-zip";
import type { Capture, ClonePackage, ClonePage } from "./types";

const MIME: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", avif: "image/avif", svg: "image/svg+xml", ico: "image/x-icon",
  mp4: "video/mp4", webm: "video/webm", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf", eot: "application/vnd.ms-fontobject", css: "text/css",
};
/** Scroll-in effects keep content hidden until a script reveals it; scripts do not run here, so show it all. */
const REVEAL = "<style>[data-aos],.wow,.reveal,.animate__animated,.animated,[data-animate],[data-sal]{opacity:1!important;visibility:visible!important;transform:none!important;animation:none!important;transition:none!important}</style>";
const MAX_PAGES = 40;

export type TemplateProgress = (page: number, total: number) => void;

export async function templatePackage(zip: Uint8Array, fileName: string, progress?: TemplateProgress): Promise<ClonePackage> {
  const plan = await planTemplate(zip, fileName);
  if (!plan.pages.length) throw new Error("This ZIP has no HTML pages: it is neither a clone package nor a website template");
  const host = `${(plan.name || "template").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "template"}.template`;
  const origin = `https://${host}`;
  const virtual = (path: string) => `${origin}/${path.split("/").map(encodeURIComponent).join("/")}`;
  const pageUrl = (path: string) => (/^index\.html?$/i.test(path) ? `${origin}/` : virtual(path));

  const notes: TemplateNote[] = [];
  const blobs = new Map<string, string>(); // template path → blob: address (what the frame loads)
  const back = new Map<string, string>(); // blob: address → stable address (what the plan sees)
  const assets = new Map<string, Uint8Array>();
  const made: string[] = [];
  const blobOf = (bytes: Uint8Array, type: string) => { const u = URL.createObjectURL(new Blob([bytes as BlobPart], { type })); made.push(u); return u; };
  try {
    // Pictures, fonts and SVG first; stylesheets after, with the addresses inside them pointing at those.
    for (const a of plan.assets) {
      if (a.kind === "style") continue;
      const u = blobOf(a.bytes, MIME[extOf(a.path)] ?? "application/octet-stream");
      blobs.set(a.path, u);
      back.set(u, virtual(a.path));
      assets.set(virtual(a.path), a.bytes);
    }
    // Google Fonts the template links to become font files of its own (copied into Media with the design), so
    // the site does not depend on Google for its type. Without a connection they stay links (3.9).
    const google = await googleFonts(plan, (bytes, type, name) => {
      const u = blobOf(bytes, type);
      if (name) { back.set(u, `${origin}/google-fonts/${name}`); assets.set(`${origin}/google-fonts/${name}`, bytes); }
      return u;
    }, notes);
    const swapGoogle = (text: string) => { for (const [g, u] of google) text = text.split(g).join(u).split(g.replace(/&/g, "&amp;")).join(u); return text; };
    for (const a of plan.assets) {
      if (a.kind !== "style") continue;
      const css = swapGoogle(rewriteCss(textOfBytes(a.bytes), a.path, blobs, notes));
      blobs.set(a.path, blobOf(new TextEncoder().encode(css), "text/css"));
    }

    const pages: ClonePage[] = [];
    const list = plan.pages.slice(0, MAX_PAGES);
    if (plan.pages.length > MAX_PAGES) notes.push({ path: plan.pages[MAX_PAGES].path, reason: `only the first ${MAX_PAGES} pages are read` });
    for (const [i, page] of list.entries()) {
      progress?.(i, list.length);
      let html = swapGoogle(buildPageHtml(plan, page, blobs, notes))
        .replace(/__EP_PAGE_(\d+)__/g, (_m, n: string) => pageUrl(plan.pages[Number(n)]?.path ?? "index.html"))
        .replace(/__EP_FORM_\d+_\d+__/g, "#")
        .replace(/\sloading\s*=\s*(["']?)lazy\1/gi, "")
        // In-page links ("#services") belong to this page (a frame's relative addresses resolve against the admin).
        .replace(/(\shref\s*=\s*)(["'])#/gi, `$1$2${pageUrl(page.path)}#`);
      html = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${REVEAL}</head>`) : REVEAL + html;
      const capture = await captureHtml(html, pageUrl(page.path));
      // blob: addresses → stable ones (stylesheets are not files of their own in the plan: their rules are
      // carried by the sections that use them).
      let json = JSON.stringify(capture);
      for (const [u, v] of back) json = json.split(u).join(v);
      for (const [path, u] of blobs) if (!back.has(u)) json = json.split(u).join(virtual(path));
      const cap = JSON.parse(json) as Capture;
      cap.meta.url = pageUrl(page.path);
      pages.push({ n: i + 1, url: pageUrl(page.path), path: /^index\.html?$/i.test(page.path) ? "/" : `/${page.path}`, title: page.title || cap.meta.title || page.path, capture: cap, shots: {} });
    }
    progress?.(list.length, list.length);
    return {
      source: origin, startUrl: `${origin}/`, createdAt: new Date().toISOString(), login: false, pages, assets,
      skipped: [...plan.skipped, ...notes].slice(0, 200).map((n) => ({ url: virtual(n.path), reason: n.reason })),
    };
  } finally {
    for (const u of made) URL.revokeObjectURL(u);
  }
}

const GOOGLE_CSS = /(?:https?:)?\/\/fonts\.googleapis\.com\/css2?\?[^"'()\s<>]+/gi;

/**
 * Downloads the Google Fonts stylesheets the template uses, and their font files (Latin only), in the admin's
 * browser. Returns each stylesheet address (as written in the template) → a stylesheet in memory that points at
 * the downloaded files.
 */
async function googleFonts(plan: { pages: { path: string }[]; files: Map<string, Uint8Array>; assets: { kind: string; bytes: Uint8Array }[] }, store: (bytes: Uint8Array, type: string, name?: string) => string, notes: TemplateNote[]): Promise<Map<string, string>> {
  const found = new Set<string>();
  const scan = (text: string) => { for (const m of text.matchAll(GOOGLE_CSS)) found.add(m[0].replace(/&amp;/g, "&")); };
  for (const p of plan.pages) { const b = plan.files.get(p.path); if (b) scan(textOfBytes(b)); }
  for (const a of plan.assets) if (a.kind === "style") scan(textOfBytes(a.bytes));
  const out = new Map<string, string>();
  for (const ref of [...found].slice(0, 6)) {
    try {
      const res = await fetch(ref.startsWith("//") ? `https:${ref}` : ref.replace(/^http:/, "https:"), { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const css = await res.text();
      // One @font-face per character set: keep Latin (and Latin Extended) when the sheet says which is which.
      const faces = [...css.matchAll(/(\/\*\s*([\w-]+)\s*\*\/\s*)?@font-face\s*{[^}]*}/g)];
      const keep = faces.some((f) => f[2]) ? faces.filter((f) => !f[2] || /^latin(-ext)?$/.test(f[2])) : faces;
      let sheet = "";
      for (const f of keep.slice(0, 24)) {
        let face = f[0].replace(/^\/\*[\s\S]*?\*\/\s*/, "");
        for (const m of [...face.matchAll(/url\(\s*["']?(https:\/\/fonts\.gstatic\.com\/[^"')\s]+)["']?\s*\)/g)]) {
          const r = await fetch(m[1], { signal: AbortSignal.timeout(8000) });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const bytes = new Uint8Array(await r.arrayBuffer());
          if (bytes.length > 2_000_000) throw new Error("font file too large");
          const ext = (/\.(woff2|woff|ttf|otf)(?:$|\?)/i.exec(m[1])?.[1] ?? "woff2").toLowerCase();
          const name = `${m[1].split("/").slice(-3, -1).join("-").replace(/[^a-z0-9-]+/gi, "").slice(0, 60) || "font"}-${m[1].split("/").pop()!.replace(/\.[a-z0-9]+(\?.*)?$/i, "").replace(/[^a-z0-9-]+/gi, "").slice(-24)}.${ext}`;
          face = face.split(m[1]).join(store(bytes, ext === "woff2" ? "font/woff2" : ext === "woff" ? "font/woff" : "font/ttf", name));
        }
        sheet += face + "\n";
      }
      if (sheet) out.set(ref, store(new TextEncoder().encode(sheet), "text/css"));
    } catch (e) {
      notes.push({ path: "fonts", reason: `Google font not copied (${(e as Error).message}): it stays a link to ${new URL(ref.startsWith("//") ? `https:${ref}` : ref).host}` });
    }
  }
  return out;
}

/** Lays one page out in a hidden, script-less frame at desktop width and reads it with the capture script. */
async function captureHtml(html: string, url: string): Promise<Capture> {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = "position:fixed;left:-20000px;top:0;width:1440px;height:900px;border:0;pointer-events:none";
  const loaded = new Promise<void>((resolve) => { frame.onload = () => resolve(); setTimeout(resolve, 20000); });
  frame.srcdoc = html;
  document.body.appendChild(frame);
  try {
    await loaded;
    const win = frame.contentWindow as (Window & typeof globalThis) | null, doc = frame.contentDocument;
    if (!win || !doc) throw new Error("The template page could not be opened");
    await Promise.race([doc.fonts?.ready ?? Promise.resolve(), wait(6000)]);
    await Promise.race([Promise.all(Array.from(doc.images).map((img) => (img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; })))), wait(8000)]);
    // The capture script reads `window`, `document` and `location` of the page it runs in: here, the frame's,
    // with the page's own (made-up) address so its links count as links within the template.
    const u = new URL(url);
    const location = { href: url, hostname: u.hostname, host: u.host, origin: u.origin, pathname: u.pathname, protocol: u.protocol };
    const run = new Function("window", "document", "location", "return eval(arguments[3]);") as (w: Window, d: Document, l: unknown, src: string) => Capture;
    const capture = run(win, doc, location, CAPTURE_SCRIPT);
    if (!capture || !Array.isArray(capture.sections)) throw new Error("The template page could not be read");
    return capture;
  } finally {
    frame.remove();
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
