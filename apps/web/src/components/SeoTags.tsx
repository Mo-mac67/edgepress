import type { SeoSettings, SiteSettings } from "@/lib/cms-types";

/** Site verification and Organization JSON-LD. Stored tracker IDs are inert. */
export function SeoTags({ seo, settings }: { seo: SeoSettings; settings: SiteSettings }) {
  const site = process.env.SITE_URL ?? "";
  const ld = {
    "@context": "https://schema.org",
    "@type": seo.business.type || "Organization",
    name: settings.brandName,
    url: site,
    telephone: settings.phone || undefined,
    email: settings.email || undefined,
    address: settings.address ? { "@type": "PostalAddress", streetAddress: settings.address } : undefined,
    priceRange: seo.business.priceRange || undefined,
    openingHours: seo.business.openingHours || undefined,
    areaServed: settings.serviceAreas?.map((a) => ({ "@type": "City", name: a })),
    image: seo.defaultOgImage ? `${site}${seo.defaultOgImage}` : undefined,
    ...(seo.business.latitude && seo.business.longitude
      ? { geo: { "@type": "GeoCoordinates", latitude: seo.business.latitude, longitude: seo.business.longitude } }
      : {}),
    sameAs: [settings.social.facebook, settings.social.instagram, settings.social.linkedin, settings.social.youtube].filter(Boolean),
  };

  return (
    <>
      {seo.googleVerification && <meta name="google-site-verification" content={seo.googleVerification} />}
      {seo.bingVerification && <meta name="msvalidate.01" content={seo.bingVerification} />}

      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, "\\u003c") }} />
    </>
  );
}
