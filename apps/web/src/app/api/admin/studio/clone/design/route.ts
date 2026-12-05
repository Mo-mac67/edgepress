import { NextResponse } from "next/server";
import { saveDesignDraft } from "@/lib/design-draft";
import { CHROME_KEYS, type Chrome } from "@/lib/design-draft-types";
import { getJob, updateJob } from "@/lib/clone-store";
import { getTheme } from "@/lib/cms-store";
import { FONT_PAIRS, RADII, safeThemeFont, type Localized, type NavItem, type ThemeSettings } from "@/lib/cms-types";
import { safeImageUrl } from "@edgepress/core/block-style";
import { ownerJson } from "../../guard";

export const dynamic = "force-dynamic";

const text = (v: unknown, n = 200) => String(v ?? "").slice(0, n);
const loc = (v: unknown): Localized => Object.fromEntries(Object.entries(v && typeof v === "object" ? v : {}).filter(([k, x]) => /^[a-z]{2}(-[a-z]{2})?$/.test(k) && typeof x === "string").map(([k, x]) => [k, text(x, 300)])) as Localized;
const href = (v: unknown) => { const s = text(v, 500).trim(); return /^(javascript|data|vbscript):/i.test(s) ? "" : s; };

/** The cloned site's design becomes the design draft (Appearance shows it to review and publish). */
export async function POST(request: Request) {
  const r = await ownerJson<{ jobId?: string; theme?: Partial<ThemeSettings>; nav?: NavItem[]; brandName?: string; footerTagline?: Localized; chrome?: Chrome }>(request, 512 * 1024);
  if ("error" in r) return r.error;
  const b = r.body;
  if (!b.jobId || !(await getJob(b.jobId))) return NextResponse.json({ error: "No such job" }, { status: 404 });
  const base = await getTheme();
  const t = b.theme ?? {};
  const theme: ThemeSettings = {
    ...base, preset: "cloned",
    colors: { ...base.colors, ...Object.fromEntries(Object.entries(t.colors ?? {}).filter(([, v]) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v))) },
    fontPair: t.fontPair && t.fontPair in FONT_PAIRS ? t.fontPair : base.fontPair,
    radius: t.radius && t.radius in RADII ? t.radius : base.radius,
    headerStyle: t.headerStyle === "dark" || t.headerStyle === "light" ? t.headerStyle : base.headerStyle,
    tokens: t.tokens && typeof t.tokens === "object" ? t.tokens : base.tokens,
    customFonts: { display: safeThemeFont(t.customFonts?.display), body: safeThemeFont(t.customFonts?.body) },
    // Site-wide code is never part of a design.
    customBodyHtml: undefined, customBodyHtmlSig: undefined,
  };
  const nav: NavItem[] | undefined = Array.isArray(b.nav) ? b.nav.slice(0, 12).map((n, i) => ({
    id: text(n.id, 40) || `c${i}`, label: loc(n.label), href: href(n.href), ...(n.external ? { external: true } : {}),
    ...(Array.isArray(n.children) && n.children.length ? { children: n.children.slice(0, 12).map((c, j) => ({ id: text(c.id, 40) || `c${i}-${j}`, label: loc(c.label), href: href(c.href), ...(c.external ? { external: true } : {}) })) } : {}),
  } as NavItem)).filter((n) => Object.values(n.label).some(Boolean)) : undefined;
  const c = (b.chrome ?? {}) as Record<string, unknown>;
  const chrome: Chrome = {};
  for (const k of CHROME_KEYS) if (c[k] !== undefined) (chrome as Record<string, unknown>)[k] = c[k];
  if (chrome.logo !== undefined) chrome.logo = safeImageUrl(chrome.logo) ?? undefined;
  if (chrome.footerColumns) chrome.footerColumns = chrome.footerColumns.slice(0, 4).map((col) => ({ title: loc(col.title), links: (col.links ?? []).slice(0, 12).map((l) => ({ label: loc(l.label), href: href(l.href) })) }));
  if (chrome.headerCta) chrome.headerCta = { label: loc(chrome.headerCta.label), href: href(chrome.headerCta.href), hidden: chrome.headerCta.hidden === true };
  if (chrome.headerTagline !== undefined) chrome.headerTagline = loc(chrome.headerTagline);
  if (chrome.topBar) chrome.topBar = { enabled: chrome.topBar.enabled === true, text: loc(chrome.topBar.text), contact: chrome.topBar.contact === true, social: chrome.topBar.social === true };
  if (chrome.social) chrome.social = Object.fromEntries(Object.entries(chrome.social).map(([k, v]) => [k, href(v)])) as never;
  for (const k of ["phone", "email", "address", "hours"] as const) if (chrome[k] !== undefined) chrome[k] = text(chrome[k], 200);
  await saveDesignDraft({ theme, ...(nav?.length ? { nav } : {}), brand: { ...(b.brandName ? { brandName: text(b.brandName, 60) } : {}), ...(b.footerTagline ? { footerTagline: loc(b.footerTagline) } : {}), chrome } }, r.by, "Site clone");
  await updateJob(b.jobId, { results: { design: true } });
  return NextResponse.json({ ok: true });
}
