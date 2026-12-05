import { createHmac } from "node:crypto";
import { secretRing } from "@edgepress/core/document-crypto";
import { appSecret, safeEqual } from "./security";
import { safeHtml } from "./safe-html";

/**
 * Owner-authored custom code (header/footer/body snippets such as analytics) is rendered as-is, but only when it
 * carries a signature created when the owner saved it. Anything else (team edits, imports, restores from another
 * site, direct storage writes) falls back to the sanitizer.
 */
const secrets = () => { const ring = secretRing(); return ring.length ? ring : [appSecret()]; };
const sigWith = (secret: string, field: string, html: string) => createHmac("sha256", secret).update(`trusted-html:${field}:${html}`).digest("hex");
export const signTrustedHtml = (field: string, html: string): string => sigWith(secrets()[0], field, html);
/** True when `sig` is the owner's signature of this HTML for this field (made with this site's secret). */
export function isTrustedHtml(field: string, html: string | undefined, sig: string | undefined): boolean {
  const value = html ?? "";
  return !!(sig && value && secrets().some((s) => safeEqual(sig, sigWith(s, field, value))));
}
export function trustedHtml(field: string, html: string | undefined, sig: string | undefined): string {
  const value = html ?? "";
  return isTrustedHtml(field, value, sig) ? value : safeHtml(value);
}
