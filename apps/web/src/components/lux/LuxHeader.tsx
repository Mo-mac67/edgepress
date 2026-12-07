"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Icon } from "@/components/Icon";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries";
import { tx, type NavItem, type SiteSettings } from "@/lib/cms-types";
import { luxBrand, luxCta, luxHref, luxLogo } from "./brand";

/**
 * 4.1.2: the header of the KingsPro "lux" design (used when the site's theme is Forest Lux), kept as it was on the
 * original sites: brand mark and two-line name, centred navigation, language switch, consultation button. The
 * name and mark now come from the site settings (brand name and logo) instead of being fixed in the code.
 */
function LuxMobileMenu({ links, cta }: { links: { href: string; label: string }[]; cta: { label: string; href: string } | null }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const [seen, setSeen] = useState(pathname);
  if (seen !== pathname) { setSeen(pathname); setOpen(false); } // closes on navigation
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <>
      <button type="button" className="mobile-menu-button" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon name={open ? "x" : "menu"} size={20} />
      </button>
      {open && (
        <div className="mobile-lux-nav">
          {links.map((l) => (
            <Link key={l.href} href={l.href}>{l.label}<Icon name="arrow-right" size={16} /></Link>
          ))}
          {cta && <Link href={cta.href}>{cta.label}<Icon name="arrow-right" size={16} /></Link>}
        </div>
      )}
    </>
  );
}

export function LuxHeader({ locale, dict, nav, settings, locales, home }: { locale: Locale; dict: Dictionary; nav: NavItem[]; settings: SiteSettings; locales: string[]; home?: boolean }) {
  const base = `/${locale}`;
  const links = nav.map((item) => ({ href: luxHref(item.href, locale, item.external), label: tx(item.label, locale) }));
  const cta = luxCta(settings, locale, dict);
  const pathname = usePathname() ?? base;
  // As on the original: transparent over the home page's full-bleed hero, solid frosted paper everywhere else.
  const overHero = home ?? (pathname === base || pathname === `${base}/`); // the editor canvas says which page it shows
  const other = locales.find((l) => l !== locale);
  const otherPath = other ? pathname.replace(new RegExp(`^/${locale}(?=/|$)`), `/${other}`) : "";
  const [first, second] = luxBrand(settings.brandName);
  return (
    <header className={`lux-header no-print ${overHero ? "over-hero" : ""}`}>
      <Link className="lux-brand" href={`${base}/`} aria-label={`${settings.brandName} — home`} prefetch={false}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {luxLogo(settings) ? <img src={luxLogo(settings)} alt="" /> : null}
        <span><b>{first}</b>{second && <small>{second}</small>}</span>
      </Link>
      <nav className="lux-nav" aria-label="Primary">
        {links.map((l) => (
          <Link key={l.href} href={l.href} className={pathname === l.href ? "active" : ""}>{l.label}</Link>
        ))}
      </nav>
      <div className="lux-actions">
        {other && <Link className="language-switch" href={otherPath} title={`${locale.toUpperCase()} / ${other.toUpperCase()}`}><span>{other.toUpperCase()}</span></Link>}
        {cta && <Link className="consult-button" href={cta.href}>{cta.label}<Icon name="arrow-right" size={15} /></Link>}
        <LuxMobileMenu links={links} cta={cta} />
      </div>
    </header>
  );
}
