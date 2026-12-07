import { safeImageUrl } from "@edgepress/core/block-style";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries";
import { tx, type SiteSettings } from "@/lib/cms-types";

// 4.1.2: brand helpers of the lux header and footer (a plain module: the footer renders on the server).
/** The site's picture logo (sites from before EdgePress kept it as logoUrl). */
export function luxLogo(settings: SiteSettings): string {
  return safeImageUrl(settings.logo || (settings as SiteSettings & { logoUrl?: string }).logoUrl) ?? "";
}

/** A menu or button address as the site's own header writes it ("contact" → "/en/contact"). */
export function luxHref(href: string, locale: Locale, external = false): string {
  if (external || /^(https?:\/\/|mailto:|tel:|#)/.test(href)) return href;
  const clean = href.replace(/^\//, "");
  return `/${locale}${clean ? `/${clean}` : ""}`;
}

/** The consultation button: the site's header button setting (Settings › Header), else the theme's wording. */
export function luxCta(settings: SiteSettings, locale: Locale, dict: Dictionary): { label: string; href: string } | null {
  if (settings.headerCta?.hidden) return null;
  return { label: tx(settings.headerCta?.label, locale) || dict.nav.quote, href: luxHref(settings.headerCta?.href || "/contact", locale) };
}

/** "Kingspro Elite Cabinetry" → ["Kingspro", "Elite Cabinetry"]: the lux brand shows a bold first line and a small second. */
export function luxBrand(name: string): [string, string] {
  const clean = name.trim();
  const i = clean.indexOf(" ");
  return i < 0 ? [clean, ""] : [clean.slice(0, i), clean.slice(i + 1)];
}
