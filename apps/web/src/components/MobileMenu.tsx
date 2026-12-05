"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { SocialLinks } from "./SocialLinks";
import type { SiteSettings } from "@/lib/cms-types";
import type { Locale } from "@/i18n/config";

/**
 * The site's only navigation: a "Menu" button whose links drop straight down
 * underneath the word itself — right-aligned, NO background panel, transparent
 * over the page. Links reveal with the hero's translate-and-fade transform
 * (cubic-bezier(0.16,1,0.3,1)), staggered. Text colour follows the header
 * (white over the photo, ink once solid). Closes on link click, Escape,
 * outside click, or scroll.
 */
export function MobileMenu({
  links,
  settings,
  light = false,
  labels,
  desktop = true,
}: {
  links: { href: string; label: string; children?: { href: string; label: string }[] }[];
  ctaHref?: string;
  ctaLabel?: string;
  settings: SiteSettings;
  locale?: Locale;
  light?: boolean;
  labels?: { menu: string; close: string; openMenu: string; closeMenu: string };
  /** false: the bar shows the links on wide screens, so the button is for small screens only. */
  desktop?: boolean;
}) {
  const L = labels ?? { menu: "Menu", close: "Close", openMenu: "Open menu", closeMenu: "Close menu" };
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onScroll = () => setOpen(false);
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("scroll", onScroll);
    };
  }, [open]);

  const tel = settings.phone.replace(/[^\d+]/g, "");
  const ease = "ease-[cubic-bezier(0.16,1,0.3,1)]";
  // Flatten one level of sub-links so the reveal stagger runs top to bottom.
  const flat: { href: string; label: string; sub: boolean }[] = [];
  for (const l of links) {
    flat.push({ href: l.href, label: l.label, sub: false });
    for (const c of l.children ?? []) flat.push({ href: c.href, label: c.label, sub: true });
  }
  const onDark = light; // white over the photo, ink once the header is solid
  const linkColor = onDark
    ? "text-white [text-shadow:0_1px_12px_rgba(0,0,0,0.55)] hover:text-accent"
    : "text-brand hover:text-accent-dark";

  return (
    <div ref={ref} className={`relative ${desktop ? "" : "lg:hidden"}`}>
      <button
        type="button"
        aria-label={open ? L.closeMenu : L.openMenu}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`group relative z-[110] inline-flex items-center gap-2.5 text-xs font-semibold uppercase tracking-[0.22em] transition ${
          light ? "text-white" : "text-brand"
        }`}
      >
        <span className="flex flex-col items-end gap-[4px]">
          <span className={`block h-[1.5px] bg-current transition-all duration-300 ${open ? "w-5 translate-y-[5.5px] rotate-45" : "w-5 group-hover:w-3.5"}`} />
          <span className={`block h-[1.5px] w-3.5 bg-current transition-all duration-300 ${open ? "-translate-y-[5.5px] w-5 -rotate-45" : "group-hover:w-5"}`} />
        </span>
        <span className="hidden sm:inline">{open ? L.close : L.menu}</span>
      </button>

      {/* Links drop straight down under the word — right-aligned, no background */}
      <div
        className={`absolute end-0 top-full z-50 mt-3 flex flex-col items-end gap-0.5 text-end transition-all duration-500 ${ease} ${onDark ? "" : "rounded-xl bg-cream/95 p-4 shadow-lg backdrop-blur"} ${
          open ? "translate-y-0 opacity-100" : "pointer-events-none -translate-y-1 opacity-0"
        }`}
      >
        {flat.map((l, i) => (
          <Link
            key={`${l.href}-${i}`}
            href={l.href}
            onClick={() => setOpen(false)}
            style={{ transitionDelay: open ? `${70 + i * 50}ms` : "0ms" }}
            className={`whitespace-nowrap py-0.5 font-display font-light italic leading-tight tracking-tight transition-all duration-[600ms] ${ease} ${
              l.sub ? "text-base sm:text-lg" : "text-xl sm:text-2xl"
            } ${open ? "translate-y-0 opacity-100" : "translate-y-2 opacity-0"} ${linkColor}`}
          >
            {l.sub && <span aria-hidden className="me-1.5 opacity-50">–</span>}
            {l.label}
          </Link>
        ))}

        {(tel || settings.email) && <div
          style={{ transitionDelay: open ? `${70 + flat.length * 50}ms` : "0ms" }}
          className={`mt-3 flex flex-col items-end gap-1 text-xs font-medium transition-all duration-[600ms] ${ease} ${
            open ? "translate-y-0 opacity-100" : "translate-y-2 opacity-0"
          } ${onDark ? "text-white/75 [text-shadow:0_1px_12px_rgba(0,0,0,0.55)]" : "text-ink-soft"}`}
        >
          {tel && <a href={`tel:${tel}`} className="hover:text-accent">{settings.phone}</a>}
          {settings.email && <a href={`mailto:${settings.email}`} className="hover:text-accent">{settings.email}</a>}
        </div>}

        <SocialLinks
          settings={settings}
          size={18}
          className={`mt-2.5 justify-end ${onDark ? "text-white" : "text-brand"}`}
        />
      </div>
    </div>
  );
}
