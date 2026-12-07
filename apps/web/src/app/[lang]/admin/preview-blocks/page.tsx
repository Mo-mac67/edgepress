import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageView } from "@/components/blocks/PageView";
import { dir, isLocale, type Locale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { hasAdminTab } from "@/lib/admin-auth";
import { getPages } from "@/lib/cms-store";
import { withStaged } from "@/lib/publishing";
import { getSections } from "@/lib/section-library";
import { sectionBlocks } from "@edgepress/core/sections";
import { findBlock } from "@edgepress/core/block-tree";
import type { Block, Page } from "@/lib/cms-types";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * 4.0: a library section (`?section=<id>`, its working copy with `&draft=1`) or one block of a page
 * (`?page=<id>&block=<id>`) on its own, in the site's design, for the thumbnails of the editor's Add panel. The
 * thumbnails load it in a frame without scripts; nothing here runs the site's custom code.
 */
export default async function PreviewBlocks({ params, searchParams }: { params: Promise<{ lang: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { lang } = await params;
  if (!isLocale(lang) || !(await hasAdminTab("pages"))) notFound();
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  let blocks: Block[] = [];
  if (one("section")) {
    const s = (await getSections()).find((x) => x.id === one("section"));
    if (!s) notFound();
    blocks = sectionBlocks(s, one("draft") === "1");
  } else if (one("page") && one("block")) {
    const stored = (await getPages()).find((p) => p.id === one("page") && !p.trashed);
    const b = stored ? findBlock(withStaged(stored).blocks ?? [], one("block"))?.block : undefined;
    if (!b) notFound();
    blocks = [b];
  } else notFound();
  const locale = lang as Locale;
  const page: Page = { id: "preview", slug: "", status: "draft", title: { en: "", fr: "" }, description: { en: "", fr: "" }, blocks, mode: "blocks", updatedAt: new Date().toISOString() };
  return (
    <div dir={dir(locale)} data-ep-preview="">
      <PageView page={page} locale={locale} dict={getDictionary(locale)} />
    </div>
  );
}
