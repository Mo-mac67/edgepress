import Link from "next/link";
import { Icon } from "./Icon";
import { SocialLinks } from "./SocialLinks";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries";
import { tx, type NavItem, type SiteSettings } from "@/lib/cms-types";

function href(item: NavItem, locale: Locale): string {
  if (item.external || /^https?:\/\//.test(item.href)) return item.href;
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

  return (
    <footer className="no-print bg-brand-dark text-white/85">
      <div className="container-page grid gap-10 py-16 md:grid-cols-2 lg:grid-cols-3">
        <div>
          <Link href={base} className="font-sans text-xl font-semibold uppercase leading-none tracking-[0.16em] text-white">
            {settings.brandName}
          </Link>
          {tagline && <p className="mt-4 max-w-xs text-sm leading-relaxed text-white/70">{tagline}</p>}
          {licenseNote && <p className="mt-4 text-xs font-semibold text-accent">{licenseNote}</p>}
          <SocialLinks settings={settings} className="mt-6 text-white/85" />
        </div>

        <div className="text-sm">
          <p className="mb-4 font-display font-bold text-white">{dict.footer.quickLinksTitle}</p>
          <ul className="space-y-2.5">
            {footerNav.map((item) => (
              <li key={item.id}>
                <Link href={href(item, locale)} className="hover:text-white">{tx(item.label, locale)}</Link>
              </li>
            ))}
            <li><Link href={`${base}/privacy`} className="hover:text-white">{dict.legal.privacyTitle}</Link></li>
            <li><Link href={`${base}/terms`} className="hover:text-white">{dict.legal.termsTitle}</Link></li>
          </ul>
        </div>

        {hasContact && (
          <div className="text-sm">
            <p className="mb-4 font-display font-bold text-white">{dict.footer.contactTitle}</p>
            <ul className="space-y-3">
              {telephone && <li className="flex items-start gap-2.5"><Icon name="phone" size={17} className="mt-0.5 shrink-0 text-accent" /><a href={`tel:${telephone}`} className="hover:text-white">{settings.phone}</a></li>}
              {settings.email && <li className="flex items-start gap-2.5"><Icon name="mail" size={17} className="mt-0.5 shrink-0 text-accent" /><a href={`mailto:${settings.email}`} className="hover:text-white">{settings.email}</a></li>}
              {settings.address && <li className="flex items-start gap-2.5"><Icon name="map-pin" size={17} className="mt-0.5 shrink-0 text-accent" /><span>{settings.address}</span></li>}
              {settings.hours && <li className="flex items-start gap-2.5"><Icon name="clock" size={17} className="mt-0.5 shrink-0 text-accent" />{settings.hours}</li>}
            </ul>
          </div>
        )}
      </div>

      <div className="border-t border-line-dark">
        <p className="container-page py-6 text-xs text-white/60">
          © {new Date().getFullYear()} {settings.brandName}. {dict.footer.rights}
        </p>
      </div>
    </footer>
  );
}
