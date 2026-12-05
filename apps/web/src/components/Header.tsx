"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { MobileMenu } from "./MobileMenu";
import { Icon } from "./Icon";
import { SocialLinks } from "./SocialLinks";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries";
import { tx, type NavItem, type SiteSettings } from "@/lib/cms-types";
import { safeImageUrl } from "@edgepress/core/block-style";

function href(item: { href: string; external?: boolean }, locale: Locale): string {
  if (item.external || /^(https?:\/\/|mailto:|tel:|#)/.test(item.href)) return item.href;
  const clean = item.href.replace(/^\//, "");
  return `/${locale}${clean ? `/${clean}` : ""}`;
}

/** Text wordmark derived from the site's brand name (e.g. "EdgePress" or
 *  "Acme.ca" → "Acme" + accented ".ca"). Clean sans, uppercase, letter-spaced. */
function WordMark({ light, name }: { light: boolean; name: string }) {
  const m = name.match(/^(.*?)(\.[a-z]{2,})$/i);
  const base = m ? m[1] : name;
  const suffix = m ? m[2] : "";
  return (
    <span className={`font-sans text-[1.15rem] font-semibold uppercase leading-none tracking-[0.16em] ${light ? "text-white" : "text-brand"}`}>
      {base}
      {suffix && <span className={`ms-1 text-[0.7rem] font-medium tracking-normal ${light ? "text-accent" : "text-accent-dark"}`}>{suffix}</span>}
    </span>
  );
}

const LOGO_H = { s: "h-8", m: "h-11", l: "h-14" } as const;

/**
 * Site header. 3.8: picture logo, three layouts (menu in a drawer, menu on the bar, centred logo with the menu
 * below), over-the-first-section or always-solid mode, an optional top bar, and a configurable button.
 */
export function Header({ locale, dict, nav, settings }: { locale: Locale; dict: Dictionary; nav: NavItem[]; settings: SiteSettings }) {
  const base = `/${locale}`;
  const links = nav.map((item) => ({
    href: href(item, locale),
    label: tx(item.label, locale),
    children: (item.children ?? []).map((c) => ({ href: href(c, locale), label: tx(c.label, locale) })),
  }));
  const tel = settings.phone.replace(/[^\d+]/g, "");
  const tagline = tx(settings.headerTagline, locale);
  const layout = settings.headerLayout ?? "drawer";
  const overlay = (settings.headerMode ?? "overlay") === "overlay";
  const logo = safeImageUrl(settings.logo);
  const cta = settings.headerCta?.hidden ? null : { label: tx(settings.headerCta?.label, locale) || dict.nav.quote, href: href({ href: settings.headerCta?.href || "/contact" }, locale) };
  const top = settings.topBar?.enabled ? settings.topBar : null;
  const topText = top ? tx(top.text, locale) : "";

  // Over the first section: transparent at the top, solid (cream + ink) once scrolled. Text pages stay solid.
  const pathname = usePathname();
  const solidPage = /\/(privacy|terms|blog)(\/|$)/.test(pathname || "");
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  const solid = !overlay || scrolled || solidPage;
  const light = !solid;
  const linkCls = light ? "text-white/90 hover:text-white" : "text-brand hover:text-accent-dark";

  const brand = (
    <Link href={base} className="flex shrink-0 items-center gap-3.5">
      {logo
        // eslint-disable-next-line @next/next/no-img-element -- owner logo of any size and format (SVG included)
        ? <img src={logo} alt={settings.brandName} className={`${LOGO_H[settings.logoHeight ?? "m"]} w-auto max-w-[14rem] object-contain`} />
        : <WordMark light={light} name={settings.brandName} />}
      {tagline && layout === "drawer" && (
        <span className={`hidden border-s ps-3.5 text-[0.62rem] font-semibold uppercase tracking-[0.24em] xl:inline-block ${light ? "border-white/25 text-white/60" : "border-line text-ink-soft"}`}>{tagline}</span>
      )}
    </Link>
  );

  const inlineNav = layout !== "drawer" && (
    <nav aria-label={dict.nav.menu} className={`hidden lg:block ${layout === "centered" ? "w-full" : ""}`}>
      <ul className={`flex items-center gap-1 ${layout === "centered" ? "justify-center" : ""}`}>
        {links.map((l) => (
          <li key={l.href + l.label} className="group relative">
            <Link href={l.href} className={`inline-flex items-center gap-1 rounded-md px-3 py-2 text-sm font-semibold transition ${linkCls}`}>
              {l.label}
              {l.children.length > 0 && <Icon name="chevron-down" size={14} className="opacity-70" />}
            </Link>
            {l.children.length > 0 && (
              <ul className="invisible absolute start-0 top-full z-50 min-w-52 rounded-lg border border-line bg-surface p-1.5 opacity-0 shadow-lg transition group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100">
                {l.children.map((c) => (
                  <li key={c.href + c.label}><Link href={c.href} className="block rounded-md px-3 py-2 text-sm text-ink hover:bg-sand hover:text-heading">{c.label}</Link></li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );

  const actions = (
    <div className="flex items-center gap-5 sm:gap-7">
      {tel && layout === "drawer" && (
        <a href={`tel:${tel}`} className={`hidden text-xs font-semibold tracking-[0.1em] transition lg:inline-flex ${light ? "text-white/85 hover:text-white" : "text-brand hover:text-accent-dark"}`}>{settings.phone}</a>
      )}
      <LanguageSwitcher locale={locale} locales={settings.locales?.length ? settings.locales : undefined} onDark={light} />
      {cta && (layout === "drawer"
        ? <Link href={cta.href} className={`hidden text-xs font-semibold uppercase tracking-[0.16em] transition sm:inline-flex ${light ? "text-white hover:text-accent" : "text-brand hover:text-accent-dark"}`}>{cta.label}</Link>
        : <Link href={cta.href} className="btn-primary ep-btn-s hidden sm:inline-flex">{cta.label}</Link>)}
      <MobileMenu links={links} ctaHref={cta?.href} ctaLabel={cta?.label} settings={settings} locale={locale} light={light} desktop={layout === "drawer"}
        labels={{ menu: dict.nav.menu, close: dict.nav.close, openMenu: dict.nav.openMenu, closeMenu: dict.nav.closeMenu }} />
    </div>
  );

  const position = overlay ? "fixed inset-x-0 top-0" : "sticky top-0";
  return (
    <header className={`no-print ${position} z-40 transition-colors duration-500 ${solid ? "border-b border-line bg-cream/95 backdrop-blur" : "bg-gradient-to-b from-black/45 via-black/15 to-transparent"}`}>
      {top && (topText || top.contact || top.social) && (
        <div className={`text-xs ${solid ? "bg-brand text-white/90" : "bg-black/30 text-white/90"}`}>
          <div className="container-page flex min-h-9 flex-wrap items-center justify-between gap-x-6 gap-y-1 py-1.5">
            {topText ? <p>{topText}</p> : <span />}
            <div className="flex flex-wrap items-center gap-4">
              {top.contact && tel && <a href={`tel:${tel}`} className="inline-flex items-center gap-1.5 hover:text-white" dir="ltr"><Icon name="phone" size={13} />{settings.phone}</a>}
              {top.contact && settings.email && <a href={`mailto:${settings.email}`} className="hidden items-center gap-1.5 hover:text-white sm:inline-flex"><Icon name="mail" size={13} />{settings.email}</a>}
              {top.social && <SocialLinks settings={settings} size={15} className="text-white" />}
            </div>
          </div>
        </div>
      )}
      {layout === "centered" ? (
        <div className="container-page py-3">
          <div className="flex items-center justify-between gap-6">
            <div className="hidden flex-1 lg:block">{tel && <a href={`tel:${tel}`} dir="ltr" className={`text-xs font-semibold ${linkCls}`}>{settings.phone}</a>}</div>
            {brand}
            <div className="flex flex-1 justify-end">{actions}</div>
          </div>
          <div className="mt-2">{inlineNav}</div>
        </div>
      ) : (
        <div className="container-page flex h-[5.25rem] items-center justify-between gap-6">
          {brand}
          {inlineNav}
          {actions}
        </div>
      )}
    </header>
  );
}
