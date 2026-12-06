import { notFound } from "next/navigation";
import { redirectOrNotFound } from "@/lib/redirect-guard";
import type { Metadata } from "next";
import { PageView } from "@/components/blocks/PageView";
import { isLocale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { hasAdminTab } from "@/lib/admin-auth";
import { getPage } from "@/lib/cms-store";
import { isLive, tx } from "@/lib/cms-types";
import { isValidPreview, pinnedPreview } from "@/lib/preview";
import { withStaged } from "@/lib/publishing";

// Dynamic: the home page renders per-request from KV so edits made in the admin
// go live immediately (core to EdgePress as a CMS).
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  const { lang } = await params;
  if (!isLocale(lang)) return {};
  const page = await getPage("");
  if (!page || !isLive(page)) return {};
  return {
    title: tx(page.title, lang),
    description: tx(page.description, lang),
    keywords: page.seo?.keywords || undefined,
    robots: page.seo?.noindex ? { index: false, follow: false } : undefined,
    openGraph: page.seo?.ogImage ? { images: [{ url: page.seo.ogImage }] } : undefined,
  };
}

export default async function HomePage({ params, searchParams }: { params: Promise<{ lang: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { lang } = await params;
  if (!isLocale(lang)) return redirectOrNotFound(`/${lang}`);
  const dict = getDictionary(lang);
  const page = await getPage("");
  if (!page || page.trashed) notFound();
  const sp = await searchParams;
  const canEdit = await hasAdminTab("pages");
  const preview = typeof sp.preview === "string" ? sp.preview : undefined;
  const allowed = canEdit || isValidPreview(page.id, preview);
  const pinned = await pinnedPreview(page.id, preview);
  if (pinned) {
    return (
      <>
        <div className="fixed inset-x-0 top-0 z-[100] bg-amber-500 py-1.5 text-center text-xs font-bold text-white" data-ep-pinned-preview="">Preview of the version shared on {new Date(pinned.at).toLocaleString(lang)}</div>
        <PageView page={pinned.page} locale={lang} dict={dict} />
      </>
    );
  }
  if (!isLive(page) && !allowed) notFound();
  // Changes awaiting approval: shown only to editors and preview-link holders who ask for them.
  const staged = sp.staged === "1" && allowed && !!page.staged;
  return (
    <>
      {staged && <div className="fixed inset-x-0 top-0 z-[100] bg-amber-500 py-1.5 text-center text-xs font-bold text-white">Preview of unpublished changes</div>}
      <PageView page={staged ? withStaged(page) : page} locale={lang} dict={dict} />
    </>
  );
}
