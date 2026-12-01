import { trustedHtml } from "@/lib/trusted-html";
import { Analytics } from "@/components/Analytics";
import { FloatingQuote } from "@/components/FloatingQuote";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { ScrollFx } from "@/components/ScrollFx";
import { isLocale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { SeoTags } from "@/components/SeoTags";
import { AssistantWidget } from "@/components/AssistantWidget";
import { getNav, getSeo, getSettings, getTheme } from "@/lib/cms-store";
import { getAIConfig } from "@/lib/ai/engine";
import { getSnippets, hasSnippetTokens, renderSnippets } from "@/lib/snippets-store";

/* Public-site chrome. Owner custom HTML (header, footer, body code) renders ONLY here, never in /admin, so a
   third-party script added to the public site can never run inside the admin or its sign-in page. */
export default async function SiteLayout({ children, params }: { children: React.ReactNode; params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  if (!isLocale(lang)) return <>{children}</>;
  const dict = getDictionary(lang);
  const [nav, rawSettings, seo, aiCfg, theme] = await Promise.all([getNav(), getSettings(), getSeo(), getAIConfig(), getTheme()]);
  // Reusable snippets also work inside the custom header/footer overrides
  // (loaded only when a token is actually present).
  let settings = rawSettings;
  if (hasSnippetTokens(rawSettings.customHeaderHtml ?? "") || hasSnippetTokens(rawSettings.customFooterHtml ?? "")) {
    const snippets = await getSnippets();
    settings = {
      ...rawSettings,
      customHeaderHtml: rawSettings.customHeaderHtml ? renderSnippets(rawSettings.customHeaderHtml, snippets) : rawSettings.customHeaderHtml,
      customFooterHtml: rawSettings.customFooterHtml ? renderSnippets(rawSettings.customFooterHtml, snippets) : rawSettings.customFooterHtml,
    };
  }
  return (
    <>
        <SeoTags seo={seo} settings={settings} />
        <Analytics />
        <ScrollFx />
        {/* Advanced override (Site info → Custom header/footer): raw HTML fully
            replaces the built-in components. Rendered as <header>/<footer> so
            admin/hide-chrome selectors keep working. */}
        {settings.customHeaderHtml?.trim() ? (
          <header dangerouslySetInnerHTML={{ __html: trustedHtml("header", settings.customHeaderHtml, settings.trustedHtmlSig?.header) }} />
        ) : (
          <Header locale={lang} dict={dict} nav={nav} settings={settings} />
        )}
        <main className="flex-1">{children}</main>
        {settings.customFooterHtml?.trim() ? (
          <footer dangerouslySetInnerHTML={{ __html: trustedHtml("footer", settings.customFooterHtml, settings.trustedHtmlSig?.footer) }} />
        ) : (
          <Footer locale={lang} dict={dict} nav={nav} settings={settings} />
        )}
        <FloatingQuote
          locale={lang}
          phone={settings.phone}
          quoteLabel={dict.nav.quote}
          callLabel={lang === "fr" ? "Appeler" : "Call"}
        />
        {aiCfg.enabled && aiCfg.assistantEnabled && <AssistantWidget locale={lang} brandName={settings.brandName} />}
        {/* Site-wide custom code (Appearance → Custom code). Server-rendered
            into the document, so <script> tags execute normally on load. */}
        {theme.customBodyHtml?.trim() && <div id="ep-custom-code" dangerouslySetInnerHTML={{ __html: trustedHtml("body", theme.customBodyHtml, theme.customBodyHtmlSig) }} />}
    </>
  );
}
