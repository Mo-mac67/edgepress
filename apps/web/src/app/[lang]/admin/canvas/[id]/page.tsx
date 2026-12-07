import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { LuxHeader } from "@/components/lux/LuxHeader";
import { LuxFooter } from "@/components/lux/LuxFooter";
import { PageView } from "@/components/blocks/PageView";
import { CanvasBridge } from "@/components/blocks/CanvasBridge";
import { dir, isLocale, type Locale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { hasAdminTab } from "@/lib/admin-auth";
import { getActiveLocales, getNav, getPages, getSettings, getTheme } from "@/lib/cms-store";
import { BLOCKS, themeCss } from "@/lib/cms-types";
import { safeHtml } from "@/lib/safe-html";
import { withStaged } from "@/lib/publishing";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * 3.7 editor canvas: the page's working copy, rendered with the site's header, footer and theme exactly as
 * visitors will see it after Publish, but isolated from the site's custom code: no custom scripts, analytics or
 * chat widgets run next to the admin's session, and custom header/footer HTML is shown without scripts.
 * `?design=draft` shows the drafted design (Appearance) instead of the live one; `?v=live` the live page.
 */
export default async function CanvasPage({ params, searchParams }: { params: Promise<{ lang: string; id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { lang, id } = await params;
  if (!isLocale(lang) || !(await hasAdminTab("pages"))) notFound();
  const sp = await searchParams;
  const stored = (await getPages()).find((p) => p.id === id);
  if (!stored) notFound();
  const page = sp.v === "live" ? stored : withStaged(stored);
  const locale = lang as Locale;
  const dict = getDictionary(locale);
  let [nav, settings] = await Promise.all([getNav(), getSettings()]);
  let draftCss = "";
  let preset = (await getTheme()).preset;
  if (sp.design === "draft") {
    const { draftedDesign } = await import("@/lib/design-draft");
    const d = await draftedDesign();
    if (d) {
      nav = d.nav;
      settings = { ...settings, ...(d.chrome ?? {}), ...(d.brandName ? { brandName: d.brandName } : {}), ...(d.footerTagline ? { footerTagline: { ...settings.footerTagline, ...d.footerTagline } } : {}) };
      draftCss = themeCss(d.theme) + (d.theme.customCss?.trim() ? `\n${d.theme.customCss}` : "");
      preset = d.theme.preset;
    }
  }
  // HTML pages render in their own frame (no block editing), with links switched off like everything else here.
  const edit = sp.edit !== "0";
  const chrome = !(page.mode === "html" && page.hideChrome);
  const labels = Object.fromEntries(Object.entries(BLOCKS).map(([k, v]) => [k, v.label]));
  // 4.1.2: the Forest Lux theme has the KingsPro lux header and footer, as on the live site (SiteChrome).
  if (preset === "forest-lux") {
    const locales = await getActiveLocales();
    return (
      <div dir={dir(locale)} className="ep-lux flex min-h-screen flex-col" data-ep-canvas="">
        {/* eslint-disable-next-line @next/next/no-css-tags -- a static file loaded only for the lux design (public/lux.css) */}
        <link rel="stylesheet" href="/lux.css" precedence="lux" />
        {draftCss && <style dangerouslySetInnerHTML={{ __html: draftCss.replace(/<\/style/gi, "<\\/style") }} />}
        {chrome && (settings.customHeaderHtml?.trim() ? <header dangerouslySetInnerHTML={{ __html: safeHtml(settings.customHeaderHtml) }} /> : <LuxHeader locale={locale} dict={dict} nav={nav} settings={settings} locales={locales} home={page.slug === ""} />)}
        <main className="site-shell flex-1">
          <PageView page={page} locale={locale} dict={dict} edit={edit} />
        </main>
        {chrome && (settings.customFooterHtml?.trim() ? <footer dangerouslySetInnerHTML={{ __html: safeHtml(settings.customFooterHtml) }} /> : <LuxFooter locale={locale} dict={dict} settings={settings} />)}
        <CanvasBridge locale={locale} labels={labels} editable={edit && page.mode !== "html"} />
      </div>
    );
  }
  return (
    <div dir={dir(locale)} className="flex min-h-screen flex-col" data-ep-canvas="">
      {draftCss && <style dangerouslySetInnerHTML={{ __html: draftCss.replace(/<\/style/gi, "<\\/style") }} />}
      {chrome && (settings.customHeaderHtml?.trim() ? <header dangerouslySetInnerHTML={{ __html: safeHtml(settings.customHeaderHtml) }} /> : <Header locale={locale} dict={dict} nav={nav} settings={settings} />)}
      <main className="flex-1">
        <PageView page={page} locale={locale} dict={dict} edit={edit} />
      </main>
      {chrome && (settings.customFooterHtml?.trim() ? <footer dangerouslySetInnerHTML={{ __html: safeHtml(settings.customFooterHtml) }} /> : <Footer locale={locale} dict={dict} nav={nav} settings={settings} />)}
      <CanvasBridge locale={locale} labels={labels} editable={edit && page.mode !== "html"} />
    </div>
  );
}
