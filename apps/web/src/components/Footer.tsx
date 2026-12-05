import Link from "next/link";
import { Icon } from "./Icon";
import { SocialLinks } from "./SocialLinks";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries";
import { tx, type NavItem, type SiteSettings } from "@/lib/cms-types";
import { safeImageUrl } from "@edgepress/core/block-style";

function href(item: { href: string; external?: boolean }, locale: Locale): string {
  if (item.external || /^(https?:\/\/|mailto:|tel:)/.test(item.href)) return item.href;
  if (/^(javascript|data|vbscript):/i.test(item.href.trim())) return `/${locale}`;
  const clean = item.href.replace(/^\//, "");
  return `/${locale}${clean ? `/${clean}` : ""}`;
}

export function Footer({
  locale,
  dict,
  nav,
  settings,
}: {
  locale: Locale;
  dict: Dictionary;
  nav: NavItem[];
  settings: SiteSettings;
}) {
  const base = `/${locale}`;
  const telephone = settings.phone.replace(/[^\d+]/g, "");
  const footerNav = nav.filter((item) => !["", "privacy", "terms"].includes(item.href.replace(/^\//, "")));
  const hasContact = telephone || settings.email || settings.address || settings.hours;
  const tagline = tx(settings.footerTagline, locale);
  const licenseNote = tx(settings.licenseNote, locale);

  // 3.8: owner-defined link columns (up to 4) replace the automatic "quick links" column; a light style too.
  const columns = (settings.footerColumns ?? []).slice(0, 4).map((c) => ({ title: tx(c.title, locale), links: (c.links ?? []).slice(0, 12).map((l) => ({ label: tx(l.label, locale), href: href({ href: String(l.href ?? "") }, locale) })).filter((l) => l.label) })).filter((c) => c.title || c.links.length);
  const light = settings.footerStyle === "light";
  const C = light
    ? { root: "bg-sand text-ink", strong: "text-heading", soft: "text-ink-soft", hover: "hover:text-heading", icon: "text-accent-dark", rule: "border-line" }
    : { root: "bg-brand-dark text-white/85", strong: "text-white", soft: "text-white/70", hover: "hover:text-white", icon: "text-accent", rule: "border-line-dark" };
  const logo = safeImageUrl(settings.logo);
  const count = 1 + (columns.length || 1) + (hasContact ? 1 : 0);
  const grid = count >= 5 ? "md:grid-cols-2 lg:grid-cols-5" : count === 4 ? "md:grid-cols-2 lg:grid-cols-4" : "md:grid-cols-2 lg:grid-cols-3";

  return (
    <footer className={`no-print ${C.root}`}>
      <div className={`container-page grid gap-10 py-16 ${grid}`}>
        <div>
          <Link href={base} className={`font-sans text-xl font-semibold uppercase leading-none tracking-[0.16em] ${C.strong}`}>
            {/* eslint-disable-next-line @next/next/no-img-element -- owner logo of any size and format */}
            {logo ? <img src={logo} alt={settings.brandName} className="h-10 w-auto max-w-[12rem] object-contain" /> : settings.brandName}
          </Link>
          {tagline && <p className={`mt-4 max-w-xs text-sm leading-relaxed ${C.soft}`}>{tagline}</p>}
          {licenseNote && <p className={`mt-4 text-xs font-semibold ${C.icon}`}>{licenseNote}</p>}
          <SocialLinks settings={settings} className={`mt-6 ${light ? "text-heading" : "text-white/85"}`} />
        </div>

        {columns.length ? columns.map((c, i) => (
          <div key={i} className="text-sm">
            {c.title && <p className={`mb-4 font-display font-bold ${C.strong}`}>{c.title}</p>}
            <ul className="space-y-2.5">
              {c.links.map((l, j) => <li key={j}><Link href={l.href} className={C.hover}>{l.label}</Link></li>)}
            </ul>
          </div>
        )) : (
          <div className="text-sm">
            <p className={`mb-4 font-display font-bold ${C.strong}`}>{dict.footer.quickLinksTitle}</p>
            <ul className="space-y-2.5">
              {footerNav.map((item) => (
                <li key={item.id}>
                  <Link href={href(item, locale)} className={C.hover}>{tx(item.label, locale)}</Link>
                </li>
              ))}
              <li><Link href={`${base}/privacy`} className={C.hover}>{dict.legal.privacyTitle}</Link></li>
              <li><Link href={`${base}/terms`} className={C.hover}>{dict.legal.termsTitle}</Link></li>
            </ul>
          </div>
        )}

        {hasContact && (
          <div className="text-sm">
            <p className={`mb-4 font-display font-bold ${C.strong}`}>{dict.footer.contactTitle}</p>
            <ul className="space-y-3">
              {telephone && <li className="flex items-start gap-2.5"><Icon name="phone" size={17} className={`mt-0.5 shrink-0 ${C.icon}`} /><a href={`tel:${telephone}`} dir="ltr" className={C.hover}>{settings.phone}</a></li>}
              {settings.email && <li className="flex items-start gap-2.5"><Icon name="mail" size={17} className={`mt-0.5 shrink-0 ${C.icon}`} /><a href={`mailto:${settings.email}`} className={C.hover}>{settings.email}</a></li>}
              {settings.address && <li className="flex items-start gap-2.5"><Icon name="map-pin" size={17} className={`mt-0.5 shrink-0 ${C.icon}`} /><span>{settings.address}</span></li>}
              {settings.hours && <li className="flex items-start gap-2.5"><Icon name="clock" size={17} className={`mt-0.5 shrink-0 ${C.icon}`} />{settings.hours}</li>}
            </ul>
          </div>
        )}
      </div>

      <div className={`border-t ${C.rule}`}>
        <p className={`container-page flex flex-wrap gap-x-4 gap-y-1 py-6 text-xs ${C.soft}`}>
          {columns.length > 0 && <><Link href={`${base}/privacy`} className={C.hover}>{dict.legal.privacyTitle}</Link><Link href={`${base}/terms`} className={C.hover}>{dict.legal.termsTitle}</Link></>}
          <span>
          © <span data-visual-mask>{new Date().getFullYear()}</span> {settings.brandName}. {dict.footer.rights}</span>
        </p>
      </div>
    </footer>
  );
}
