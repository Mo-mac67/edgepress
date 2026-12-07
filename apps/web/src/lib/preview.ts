import { appSecret, safeEqual } from "./security";
import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { deleteJsonDoc, readJsonDoc, readJsonDocsByPrefix, writeJsonDoc } from "./storage";
import { withStaged } from "./publishing";
import type { Page } from "./cms-types";

/**
 * Shareable private preview links: /en/<slug>?preview=<token>. The token is `<expiry>.<digest>`, a digest of
 * the page id, the expiry and the app secret: only someone given the link can view the draft, nothing is
 * guessable, and every link stops working after its expiry (7 days by default).
 *
 * 4.1: a link made with Share preview is pinned to the version that was shared (`<expiry>.<pin>.<digest>`): the
 * page's working copy at that moment is kept with the link, so the person it was sent to sees what was meant,
 * whatever is edited afterwards. Links in Approvals still show the current changes (what Approve would publish).
 */
const sign = (pageId: string, exp: number) => createHash("sha256").update(`preview:v2:${pageId}:${exp}:${appSecret()}`).digest("hex").slice(0, 24);
const signPin = (pageId: string, exp: number, pin: string) => createHash("sha256").update(`preview:v3:${pageId}:${exp}:${pin}:${appSecret()}`).digest("hex").slice(0, 24);
const PIN_PREFIX = "preview-pin-";
type Pin = { pageId: string; exp: number; at: string; page: Page };

const clampDays = (days: number) => Math.round(Math.max(1, Math.min(30, days)) * 86400);

export function previewToken(pageId: string, days = 7): string {
  const exp = Math.floor(Date.now() / 1000) + clampDays(days);
  return `${exp.toString(36)}.${sign(pageId, exp)}`;
}

/** A link to this version of the page (its working copy now), kept until the link expires. */
export async function pinnedPreviewToken(page: Page, days = 7): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + clampDays(days);
  const pin = randomBytes(9).toString("base64url");
  const version: Page = { ...withStaged(page), staged: undefined, stagedBy: undefined, stagedAt: undefined, review: undefined };
  await writeJsonDoc(`${PIN_PREFIX}${pin}.json`, { pageId: page.id, exp, at: new Date().toISOString(), page: version } satisfies Pin);
  // Expired pins are removed as new ones are made.
  const now = Date.now() / 1000;
  for (const d of await readJsonDocsByPrefix<Pin>(PIN_PREFIX).catch(() => [])) if (d.value && d.value.exp < now) await deleteJsonDoc(d.key).catch(() => {});
  return `${exp.toString(36)}.${pin}.${signPin(page.id, exp, pin)}`;
}

export function previewExpiry(token: string): Date | null {
  const exp = parseInt(token.split(".")[0] ?? "", 36);
  return Number.isFinite(exp) ? new Date(exp * 1000) : null;
}

export function isValidPreview(pageId: string, token: string | undefined | null): boolean {
  if (!token || token.length > 80) return false;
  const parts = token.split(".");
  const exp = parseInt(parts[0] ?? "", 36);
  if (!Number.isFinite(exp) || exp * 1000 < Date.now()) return false;
  if (parts.length === 3) return /^[\w-]{12}$/.test(parts[1]) && safeEqual(parts[2], signPin(pageId, exp, parts[1]));
  return parts.length === 2 && !!parts[1] && safeEqual(parts[1], sign(pageId, exp));
}

/** The shared version of a pinned link (null for a plain link, or when the pin is gone). */
export async function pinnedPreview(pageId: string, token: string | undefined | null): Promise<{ page: Page; at: string } | null> {
  if (!token || !isValidPreview(pageId, token)) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const pin = await readJsonDoc<Pin | null>(`${PIN_PREFIX}${parts[1]}.json`, null);
  return pin && pin.pageId === pageId ? { page: { ...pin.page, id: pageId }, at: pin.at } : null;
}
