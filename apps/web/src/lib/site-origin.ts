import "server-only";

/** Use explicit deployment configuration for sensitive callbacks and links. */
export function trustedSiteOrigin(requestUrl: string): string | null {
  try {
    const configured = process.env.SITE_URL?.trim();
    const base = new URL(configured || requestUrl);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
    if ((!configured && !loopback) || base.username || base.password) return null;
    if (base.protocol !== "https:" && !(loopback && base.protocol === "http:")) return null;
    return base.origin;
  } catch {
    return null;
  }
}
