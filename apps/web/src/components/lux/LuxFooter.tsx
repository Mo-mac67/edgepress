import Link from "next/link";
import { Icon } from "@/components/Icon";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries";
import { tx, type SiteSettings } from "@/lib/cms-types";
import { luxBrand, luxCta, luxLogo } from "./brand";

/** 4.1.2: the footer of the KingsPro "lux" design (theme Forest Lux), as on the original sites: brand, serif tagline
 *  and consultation link, then address, phone, email and licence note, on deep forest. */
export function LuxFooter({ locale, dict, settings }: { locale: Locale; dict: Dictionary; settings: SiteSettings }) {
  const cta = luxCta(settings, locale, dict);
  const tel = settings.phone.replace(/[^\d+]/g, "");
  const [first, second] = luxBrand(settings.brandName);
  return (
    <footer className="lux-footer no-print">
      <div className="footer-top">
        <div className="lux-brand footer-logo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {luxLogo(settings) ? <img src={luxLogo(settings)} alt="" /> : null}
          <span><b>{first}</b>{second && <small>{second}</small>}</span>
        </div>
        <h2>{tx(settings.footerTagline, locale)}</h2>
        {cta && <Link className="footer-consult" href={cta.href}>{cta.label}<Icon name="arrow-right" size={15} /></Link>}
      </div>
      <div className="footer-bottom">
        <span>{settings.address}</span>
        <a href={`tel:${tel}`}>{settings.phone}</a>
        <a href={`mailto:${settings.email}`}>{settings.email}</a>
        <small>{tx(settings.licenseNote, locale)}</small>
      </div>
    </footer>
  );
}
