import "server-only";
import { notFound, permanentRedirect, redirect } from "next/navigation";
import { findRedirect } from "./redirects-store";
import { getActiveLocales, getPage, getPost } from "./cms-store";
import { isLive } from "./cms-types";
import { defaultLocale } from "@/i18n/config";

/** Is the internal page or post a redirect points to live? (`/about`, `/en/about`, `/blog/x`, `/fr/blog/x`) */
async function targetLive(to: string, locales: string[]): Promise<boolean> {
  if (/^https?:\/\//.test(to)) return true;
  const parts = to.split(/[?#]/)[0].replace(/^\/+|\/+$/g, "").split("/");
  const path = (locales.includes(parts[0]) ? parts.slice(1) : parts).join("/");
  const blog = /^blog\/([^/]+)$/.exec(path);
  const item = blog ? await getPost(blog[1]) : await getPage(path);
  return !!item && isLive(item);
}

/**
 * 404 interceptor: consult the redirect rules and either redirect or 404.
 * Called only when a route has already failed to resolve, so the happy path
 * never pays for the lookup. (Next serves 308/307 for permanent/temporary —
 * search engines treat 308 exactly like 301.)
 */
export async function redirectOrNotFound(fullPath: string): Promise<never> {
  const hit = await findRedirect(fullPath).catch(() => null);
  const locales = await getActiveLocales().catch(() => [defaultLocale] as string[]);
  if (hit && (!hit.requireLive || (await targetLive(hit.to, locales).catch(() => false)))) {
    if (hit.code === 302) redirect(withLocale(hit.to, locales));
    permanentRedirect(withLocale(hit.to, locales));
  }
  // An address without a language (/about, /blog/hello: how WordPress and most sites link) goes to the page in
  // the default language when that page is live, in one hop.
  const path = fullPath.split(/[?#]/)[0].replace(/^\/+|\/+$/g, "");
  if (path && !locales.includes(path.split("/")[0]) && !path.startsWith("api/") && (await targetLive(`/${path}`, locales).catch(() => false))) permanentRedirect(`/${defaultLocale}/${path}`);
  notFound();
}

/** Internal targets without a language ("/pricing") point at the default language, so a redirect never lands on a 404. */
export function withLocale(to: string, locales: string[]): string {
  if (!to.startsWith("/") || to.startsWith("//") || to === "/" || to.startsWith("/api/")) return to;
  return locales.includes(to.split(/[/?#]/)[1] ?? "") ? to : `/${defaultLocale}${to}`;
}
