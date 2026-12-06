import type { MetadataRoute } from "next";

// Rendered per request so a prebuilt release bundle uses each site's own SITE_URL.
export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  const site = process.env.SITE_URL ?? "http://localhost:3000";
  if (process.env.EDGEPRESS_STAGING === "1") return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/en/admin", "/fr/admin"] },
    sitemap: `${site}/sitemap.xml`,
  };
}
