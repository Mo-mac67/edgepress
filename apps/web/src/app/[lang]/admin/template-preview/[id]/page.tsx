import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { PageView } from "@/components/blocks/PageView";
import { TemplatePreviewLinks } from "@/components/TemplatePreviewLinks";
import { dir, isLocale, type Locale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { getRole } from "@/lib/admin-auth";
import { getSettings } from "@/lib/cms-store";
import { themeCss, type Page } from "@/lib/cms-types";
import { siteTemplate, templateNav } from "@/lib/site-templates";
import { brandedPages, templateChrome } from "@/lib/site-template-install";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * 4.0: a built-in template as it would look on this site, before installing it: its design, header, footer, menu
 * and pages (`?p=<address>`), with the site's name. Nothing is saved. Links between the template's pages stay
 * in the preview; other links and forms do nothing. The site's custom code never runs here.
 */
export default async function TemplatePreview({ params, searchParams }: { params: Promise<{ lang: string; id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { lang, id } = await params;
  if (!isLocale(lang) || (await getRole()) !== "super") notFound();
  const t = siteTemplate(id);
  if (!t) notFound();
  const sp = await searchParams;
  const slug = typeof sp.p === "string" ? sp.p : "";
  const live = await getSettings();
  const brand = live.brandName || t.name;
  const pages = brandedPages(t, brand);
  const tp = pages.find((p) => p.slug === slug);
  if (!tp) notFound();
  const locale = lang as Locale;
  const dict = getDictionary(locale);
  const settings = { ...live, ...templateChrome(t), brandName: brand, customHeaderHtml: "", customFooterHtml: "" };
  const page: Page = { id: `template-${t.id}`, slug: tp.slug, status: "draft", title: { en: tp.title, fr: tp.title }, description: { en: tp.description, fr: tp.description }, blocks: tp.blocks, mode: "blocks", updatedAt: new Date().toISOString() };
  const css = themeCss(t.theme) + (t.theme.customCss?.trim() ? `\n${t.theme.customCss}` : "");
  return (
    <div dir={dir(locale)} className="flex min-h-screen flex-col" data-ep-template-preview={t.id}>
      <style dangerouslySetInnerHTML={{ __html: css.replace(/<\/style/gi, "<\\/style") }} />
      <Header locale={locale} dict={dict} nav={templateNav(t)} settings={settings} />
      <main className="flex-1">
        <PageView page={page} locale={locale} dict={dict} />
      </main>
      <Footer locale={locale} dict={dict} nav={templateNav(t)} settings={settings} />
      <TemplatePreviewLinks base={`/${locale}/admin/template-preview/${t.id}`} locale={locale} slugs={pages.map((p) => p.slug)} />
    </div>
  );
}
