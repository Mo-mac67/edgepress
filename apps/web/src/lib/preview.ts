import { appSecret, safeEqual } from "./security";
import "server-only";
import { createHash } from "node:crypto";

/**
 * Shareable private preview links: /en/<slug>?preview=<token>. The token is `<expiry>.<digest>`, a digest of
 * the page id, the expiry and the app secret: only someone given the link can view the draft, nothing is
 * guessable, and every link stops working after its expiry (7 days by default).
 */
const sign = (pageId: string, exp: number) => createHash("sha256").update(`preview:v2:${pageId}:${exp}:${appSecret()}`).digest("hex").slice(0, 24);

export function previewToken(pageId: string, days = 7): string {
  const exp = Math.floor(Date.now() / 1000) + Math.round(Math.max(1, Math.min(30, days)) * 86400);
  return `${exp.toString(36)}.${sign(pageId, exp)}`;
}

export function previewExpiry(token: string): Date | null {
  const exp = parseInt(token.split(".")[0] ?? "", 36);
  return Number.isFinite(exp) ? new Date(exp * 1000) : null;
}

export function isValidPreview(pageId: string, token: string | undefined | null): boolean {
  if (!token || token.length > 64) return false;
  const [e, digest] = token.split(".");
  const exp = parseInt(e ?? "", 36);
  if (!digest || !Number.isFinite(exp) || exp * 1000 < Date.now()) return false;
  return safeEqual(digest, sign(pageId, exp));
}
