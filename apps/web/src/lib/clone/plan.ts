/**
 * A whole clone, planned in the admin's browser before anything is written (3.8):
 * design (theme draft), header and footer settings, menu, one draft per page with its blocks, forms to create,
 * redirects from the old addresses, and the files to upload. Pure functions: the Studio applies the plan.
 */
import { slugify } from "@edgepress/core/translit";
import type { NavItem, ThemeSettings } from "../cms-types";
import type { Chrome } from "../design-draft-types";
import { mapSection, makeLoc, type DraftBlock, type FormRequest } from "./map";
import { mapStrings } from "./html";
import type { Capture, CaptureLink, ClonePackage, CloneMode } from "./types";

export interface PagePlan {
  n: number; url: string; path: string; slug: string; home: boolean; title: string; description: string; ogImage: string;
  blocks: DraftBlock[]; sections: { index: number; kind: string; exact: boolean; confidence: number; notes: string[] }[];
  forms: FormRequest[]; noindex: boolean;
  /** The address is already used on this site (with replaceExisting, the clone becomes that page's working copy). */
  replaces: boolean;
}
export interface ClonePlan {
  locale: string; source: string;
  pages: PagePlan[];
  theme: ThemeSettings; fonts: { slot: "display" | "body"; family: string; url: string }[];
  chrome: Chrome; nav: NavItem[]; brandName: string; footerTagline?: Record<string, string>;
  redirects: { from: string; to: string }[];
  /** Source addresses of the files the plan uses (pictures, fonts, logo). */
  assets: string[];
  notes: string[];
}

// ─── colours ────────────────────────────────────────────────
const isHex = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
function lum(hex: string): number { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }
function mix(a: string, b: string, t: number): string { let o = "#"; for (let i = 1; i < 7; i += 2) o += Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, "0"); return o; }
const SERIF = /serif|georgia|times|garamond|playfair|merriweather|lora|baskerville|cormorant|fraunces|libre caslon|crimson|pt serif|noto serif|dm serif|roboto slab|zilla/i;

/** The source site's look as an EdgePress theme (the current theme fills anything not found). */
export function designFrom(cap: Capture, base: ThemeSettings): { theme: ThemeSettings; fonts: { slot: "display" | "body"; family: string; url: string }[] } {
  const d = cap.design;
  const darks = [cap.header?.dark ? cap.header.bg : "", cap.footer?.dark ? cap.footer.bg : "", ...d.backgrounds].filter((c) => isHex(c) && lum(c) < 0.3);
  const brand = darks[0] ?? (isHex(d.headings[0]) && lum(d.headings[0]) < 0.4 ? d.headings[0] : base.colors.brand);
  const accent = d.buttons.find((c) => isHex(c) && lum(c) > 0.08 && lum(c) < 0.92 && c.toLowerCase() !== brand.toLowerCase()) ?? base.colors.accent;
  const bg = isHex(d.pageBg) ? d.pageBg : "#ffffff";
  const ink = d.text.find((c) => isHex(c) && Math.abs(lum(c) - lum(bg)) > 0.45) ?? base.colors.ink;
  const heading = d.headings.find((c) => isHex(c) && Math.abs(lum(c) - lum(bg)) > 0.4) ?? brand;
  const surface = lum(bg) > 0.9 ? "#ffffff" : bg;
  const serifDisplay = SERIF.test(d.displayFont), serifBody = SERIF.test(d.bodyFont);
  const fontPair = serifDisplay && serifBody ? "elegant" : serifDisplay ? "editorial" : "modern";
  const r = d.buttonRadius;
  const theme: ThemeSettings = {
    ...base,
    preset: "cloned",
    colors: {
      ...base.colors,
      brand, brandDark: mix(brand, "#000000", 0.3), brandSoft: mix(brand, "#ffffff", 0.88),
      accent, accentDark: mix(accent, "#000000", 0.22), accentSoft: mix(accent, "#ffffff", 0.86), accentInk: lum(accent) > 0.6 ? "#111111" : "#ffffff",
      bg, surface, heading, ink, inkSoft: mix(ink, bg, 0.38), line: mix(ink, bg, 0.86), sand: mix(bg, ink, 0.04), cream: mix(bg, ink, 0.02),
    },
    fontPair,
    radius: r >= 20 ? "round" : r >= 5 ? "soft" : "sharp",
    headerStyle: cap.header?.dark ? "dark" : "light",
    tokens: {
      // The nearest of EdgePress' widths (66, 76 and 88 rem).
      container: !d.container ? "default" : (["narrow", "default", "wide"] as const)[[1056, 1216, 1408].reduce((best, w, i, all) => (Math.abs(w - d.container!) < Math.abs(all[best] - d.container!) ? i : best), 1)],
      shadow: d.cardShadows >= 2 ? (d.cards >= 2 ? "soft" : "strong") : "none",
      buttonCase: d.buttonUpper ? "upper" : "normal",
      headingWeight: (["500", "600", "700", "800"] as const).reduce((a, w) => (Math.abs(Number(w) - Number(d.headingWeight || 700)) < Math.abs(Number(a) - Number(d.headingWeight || 700)) ? w : a), "700" as "500" | "600" | "700" | "800"),
      baseSize: String(Math.min(18, Math.max(15, Math.round(d.baseSize || 16)))) as "15" | "16" | "17" | "18",
    },
  };
  // The site's own fonts (when the file was captured): woff2 first.
  const fileFor = (family: string) => {
    const faces = d.fonts.filter((f) => f.family.toLowerCase() === family.toLowerCase());
    const urls = faces.flatMap((f) => f.urls);
    return urls.find((u) => /\.woff2(\?|$)/i.test(u)) ?? urls.find((u) => /\.woff(\?|$)/i.test(u)) ?? urls.find((u) => /\.(ttf|otf)(\?|$)/i.test(u));
  };
  const fonts: { slot: "display" | "body"; family: string; url: string }[] = [];
  const bodyUrl = d.bodyFont && fileFor(d.bodyFont), displayUrl = d.displayFont && fileFor(d.displayFont);
  if (bodyUrl) fonts.push({ slot: "body", family: d.bodyFont, url: bodyUrl });
  if (displayUrl) fonts.push({ slot: "display", family: d.displayFont, url: displayUrl });
  return { theme, fonts };
}

// ─── addresses ──────────────────────────────────────────────
/** The EdgePress slug for a source path: "/" → "" (home), "/about.html" → "about", "/services/web/" → "services/web". */
export function slugForPath(path: string): string {
  const clean = decodeURIComponentSafe(path.split(/[?#]/)[0]).replace(/\/index\.(html?|php|aspx?)$/i, "/").replace(/\.(html?|php|aspx?)$/i, "");
  return clean.split("/").map((p) => slugify(p, 60)).filter(Boolean).join("/").slice(0, 120);
}
function decodeURIComponentSafe(s: string) { try { return decodeURIComponent(s); } catch { return s; } }
const keyOf = (u: string) => { try { const x = new URL(u); return (x.hostname.replace(/^www\./, "") + x.pathname.replace(/\/index\.(html?|php)$/i, "/").replace(/\/$/, "")).toLowerCase(); } catch { return ""; } };

/** The whole plan. `existingSlugs`: slugs already used on this site (new pages get unique ones). */
export function planClone(pkg: ClonePackage, opts: {
  locale: string; mode: CloneMode; base: ThemeSettings; existingSlugs: string[]; pageModes?: Record<number, CloneMode>; include?: number[];
  /** Pages whose address is already used go into that page (as its working copy). */ replaceExisting?: boolean;
  /**
   * 3.9: a ready-made template, not the owner's old site. Only its look becomes the site's design (colours, fonts,
   * corners, buttons, page width, header layout, footer style): the site keeps its own menu, logo, name, contact
   * details, footer links and footer line, and no redirects are made. Its home page becomes a draft page too,
   * unless replaceExisting puts the template's pages into the pages with the same address.
   */
  template?: boolean;
}): ClonePlan {
  const L = makeLoc(opts.locale);
  const notes: string[] = [];
  const pagesIn = pkg.pages.filter((p) => !opts.include || opts.include.includes(p.n));
  const home = pagesIn.find((p) => p.path === "/" || /^\/index\.(html?|php)$/i.test(p.path)) ?? pagesIn[0];
  const homeIsHome = !opts.template || !!opts.replaceExisting;
  // Slugs: unique among themselves and the site's other pages (the home page keeps "").
  const taken = new Set(opts.replaceExisting ? [] : opts.existingSlugs.filter(Boolean));
  const slugs = new Map<number, string>();
  for (const p of pagesIn) {
    if (p === home && homeIsHome) { slugs.set(p.n, ""); continue; }
    const base = slugForPath(p.path) || slugify(p.title, 60) || `page-${p.n}`;
    let s = base;
    for (let k = 2; taken.has(s); k++) s = `${base}-${k}`;
    taken.add(s);
    slugs.set(p.n, s);
  }
  const byKey = new Map(pagesIn.map((p) => [keyOf(p.url), p.n]));
  /** A cloned page's address as "slug#part" ("" is the home page), or null for any other address. */
  const pageLink = (u: string): string | null => {
    const n = byKey.get(keyOf(u));
    if (n === undefined) return null;
    return slugs.get(n)! + (u.includes("#") ? u.slice(u.indexOf("#")) : "");
  };
  const inHtml = (l: string) => `/${opts.locale}${l.startsWith("#") || !l ? l : `/${l}`}`;
  /** Menu and footer links: the slug without the language (the header adds it), or the full address. */
  const navHref = (href: string) => pageLink(href) ?? href;

  const homeCap = home.capture;
  const { theme, fonts } = designFrom(homeCap, opts.base);
  const assets = new Set<string>(fonts.map((f) => f.url));

  const pages: PagePlan[] = pagesIn.map((p) => {
    const cap = p.capture;
    const mode = opts.pageModes?.[p.n] ?? opts.mode;
    const blocks: DraftBlock[] = [];
    const sections: PagePlan["sections"] = [];
    const forms: FormRequest[] = [];
    let fontFaces = true;
    cap.sections.forEach((s, i) => {
      const m = mapSection(s, { locale: opts.locale, first: i === 0, mode, formKey: `${p.n}-${i}`, pageBg: cap.design.pageBg });
      for (const b of m.blocks) {
        // Exact sections carry the page's shared CSS (variables, body type); fonts are declared once per page.
        if (b.type === "section") {
          const base = fontFaces ? cap.baseCss : cap.baseCss.replace(/@font-face\s*\{[^}]*\}/g, "");
          fontFaces = false;
          b.data = { html: b.data.html, css: `${base}\n${b.data.css ?? ""}`.slice(0, 400_000) };
        }
        blocks.push(b);
      }
      forms.push(...m.forms);
      sections.push({ index: i, kind: m.kind, exact: m.exact, confidence: m.confidence, notes: m.notes });
    });
    // Links between cloned pages point at the new pages (block links take the slug, HTML the full path);
    // everything else stays as it was.
    const fixed = blocks.map((b) => mapStrings(b, (str) => {
      if (/^https?:\/\/\S+$/.test(str)) return pageLink(str) ?? str;
      if (str.includes('href="')) return str.replace(/href="(https?:[^"]+)"/g, (m, u: string) => { const l = pageLink(u); return l === null ? m : `href="${inHtml(l)}"`; });
      return str;
    }));
    for (const s of cap.sections) {
      for (const i of s.images) assets.add(i.src);
      for (const u of s.bgImages) assets.add(u);
      for (const it of s.items) if (it.img?.src) assets.add(it.img.src);
      for (const f of s.frames) { if (f.tag === "video") assets.add(f.src); if (f.poster) assets.add(f.poster); }
      for (const m of `${s.css}\n${s.html}`.matchAll(/url\(\s*["']?(https?:[^"')]+)["']?\s*\)/g)) assets.add(m[1]);
      for (const m of s.html.matchAll(/\s(?:src|poster)="(https?:[^"]+)"/g)) assets.add(m[1]);
    }
    for (const m of cap.baseCss.matchAll(/url\(\s*["']?(https?:[^"')]+)["']?\s*\)/g)) assets.add(m[1]);
    if (cap.meta.ogImage) assets.add(cap.meta.ogImage);
    return {
      n: p.n, url: p.url, path: p.path, slug: slugs.get(p.n)!, home: p === home && homeIsHome, title: (cap.meta.title || p.title).slice(0, 120), description: cap.meta.description.slice(0, 300),
      ogImage: cap.meta.ogImage, blocks: fixed, sections, forms, noindex: /noindex/i.test(cap.meta.robots), replaces: (p === home && homeIsHome) || (!!opts.replaceExisting && opts.existingSlugs.includes(slugs.get(p.n)!)),
    };
  });

  // Menu (one level of children), header and footer.
  const nav: NavItem[] = (homeCap.header?.menu ?? []).slice(0, 10).map((m, i) => ({
    id: `c${i}`, label: L(m.label), href: navHref(m.href), ...(isExternal(m.href, pkg.source) ? { external: true } : {}),
    ...(m.children.length ? { children: m.children.slice(0, 12).map((c, j) => ({ id: `c${i}-${j}`, label: L(c.label), href: navHref(c.href), ...(isExternal(c.href, pkg.source) ? { external: true } : {}) })) } : {}),
  } as NavItem));
  const h = homeCap.header, f = homeCap.footer;
  if (h?.logo?.src) assets.add(h.logo.src);
  const social: Record<string, string> = {};
  for (const [k, v] of Object.entries(f?.social ?? {})) if (["facebook", "instagram", "linkedin", "youtube", "x", "tiktok", "whatsapp", "telegram", "pinterest"].includes(k)) social[k] = v;
  const footLink = (l: CaptureLink) => ({ label: L(l.label), href: navHref(l.href) });
  const chrome: Chrome = {
    ...(h?.logo?.src ? { logo: h.logo.src } : {}),
    logoHeight: !h?.logo ? "m" : h.logo.h <= 32 ? "s" : h.logo.h >= 56 ? "l" : "m",
    headerLayout: h?.layout ?? "drawer",
    headerTagline: L(""), // the starter's "Powered by EdgePress" does not belong next to the cloned site's logo
    headerMode: h?.overlay && pages[0]?.blocks[0]?.type === "hero" ? "overlay" : "solid",
    ...(h?.cta ? { headerCta: { label: L(h.cta.label), href: navHref(h.cta.href) } } : { headerCta: { hidden: true } }),
    ...(h?.topBar?.text ? { topBar: { enabled: true, text: L(h.topBar.text.replace(homeCap.contact.phone, "").replace(/[·|–-]\s*$/, "").trim() || h.topBar.text), contact: h.topBar.contact, social: h.topBar.social } } : {}),
    ...(f?.columns.length ? { footerColumns: f.columns.slice(0, 4).map((c) => ({ title: L(c.title), links: c.links.slice(0, 12).map(footLink) })) } : {}),
    footerStyle: f && !f.dark ? "light" : "dark",
    ...(Object.keys(social).length ? { social: { facebook: "", instagram: "", linkedin: "", youtube: "", ...social } } : {}),
    ...(homeCap.contact.phone ? { phone: homeCap.contact.phone } : {}),
    ...(homeCap.contact.email ? { email: homeCap.contact.email } : {}),
    ...(homeCap.contact.address ? { address: homeCap.contact.address } : {}),
  };
  if (h?.logo?.svg && !h.logo.src) notes.push("The logo is drawn in the page (SVG): it is saved to Media as an SVG file.");
  const titles = pagesIn.map((p) => p.capture.meta.title);
  const brandName = (h?.logo?.alt && h.logo.alt.length <= 40 ? h.logo.alt : commonPart(titles) || new URL(pkg.source).hostname.replace(/^www\./, "")).slice(0, 60);

  // Old addresses lead to the new pages.
  const redirects = pages.filter((p) => !p.home || p.path !== "/").flatMap((p) => {
    const to = `/${opts.locale}${p.slug ? `/${p.slug}` : ""}`;
    const from = p.path.split("?")[0];
    return from && from !== "/" && from !== to && /^\/[\w./%-]*$/.test(from) ? [{ from, to }] : [];
  });
  if (opts.template) {
    notes.unshift("Only the template's look becomes your site's design (colours, fonts, corners, buttons, page width, header layout, footer style): publish it in Appearance and every page follows it. Your menu, logo, name, contact details and footer links stay as they are. The template's pages are drafts to take layouts from.");
    const look: Chrome = { headerLayout: chrome.headerLayout, headerMode: chrome.headerMode, footerStyle: chrome.footerStyle };
    return { locale: opts.locale, source: pkg.source, pages, theme, fonts, chrome: look, nav: [], brandName: "", redirects: [], assets: [...assets].filter((u) => /^https?:\/\//.test(u) && u !== h?.logo?.src), notes };
  }
  if (homeCap.trackers) notes.push("The source site had tracking scripts (analytics, ads): they were not copied. Add your own in Appearance › Custom code if you need them.");
  if (pkg.skipped.length) notes.push(`${pkg.skipped.length} page(s) or file(s) were not captured; see the list in the job.`);
  // The starter site's footer line ("This site runs on EdgePress.") does not belong to the cloned site.
  const footerTagline = { en: "", fr: "", [opts.locale]: "" };
  return { locale: opts.locale, source: pkg.source, pages, theme, fonts, chrome, nav, brandName, footerTagline, redirects, assets: [...assets].filter((u) => /^https?:\/\//.test(u)), notes };
}

function isExternal(href: string, source: string) { try { return new URL(href).hostname.replace(/^www\./, "") !== new URL(source).hostname.replace(/^www\./, ""); } catch { return false; } }
/** The part every page title shares ("About · Maple Bakery", "Menu · Maple Bakery" → "Maple Bakery"). */
export function commonPart(titles: string[]): string {
  const parts = titles.filter(Boolean).map((t) => t.split(/\s+[|·•–—-]\s+/).map((x) => x.trim()));
  if (!parts.length) return "";
  if (parts.length === 1) return parts[0].length > 1 ? parts[0][parts[0].length - 1] : parts[0][0];
  return parts[0].find((p) => parts.every((list) => list.includes(p))) ?? "";
}
