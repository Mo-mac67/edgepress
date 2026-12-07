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
import { getActiveLocales, getNav, getSeo, getSettings, getTheme } from "@/lib/cms-store";
import { LuxHeader } from "@/components/lux/LuxHeader";
import { LuxFooter } from "@/components/lux/LuxFooter";
import { getAIConfig } from "@/lib/ai/engine";
import { getSnippets, hasSnippetTokens, renderSnippets } from "@/lib/snippets-store";
import { siteSnippets, type RenderedSnippet } from "@/lib/code-snippets";
import { splitHead } from "@/lib/snippet-head";
import { ScopedSnippets } from "@/components/ScopedSnippets";

/** Site-wide code snippets for one place in the page (4.0). Head: meta and link tags go into <head>, the rest runs
 *  first thing in the page. */
function SnippetCode({ items, placement }: { items: RenderedSnippet[]; placement: RenderedSnippet["placement"] }) {
  const mine = items.filter((s) => s.placement === placement);
  if (!mine.length) return null;
  if (placement !== "head") return <div data-ep-snippets={placement} style={{ display: "contents" }} dangerouslySetInnerHTML={{ __html: mine.map((s) => s.html).join("\n") }} />;
  const split = mine.map((s) => splitHead(s.html));
  const rest = split.map((x) => x.rest).filter(Boolean).join("\n");
  return (
    <>
      {split.flatMap((x, i) => x.tags.map((t, j) => (t.tag === "meta"
        ? <meta key={`m${i}-${j}`} {...t.props} />
        // A stylesheet goes into <head> with React's precedence; other links (preconnect, icons) go there as they are.
        : <link key={`l${i}-${j}`} {...t.props} {...(t.props.rel === "stylesheet" ? { precedence: "snippets" } : {})} />)))}
      {rest && <div data-ep-snippets="head" style={{ display: "contents" }} dangerouslySetInnerHTML={{ __html: rest }} />}
    </>
  );
}

/* Public-site chrome. Owner custom HTML (header, footer, body code), code snippets, analytics and the assistant
   render ONLY here, never around the admin (at /admin or at a custom admin address, 4.1), so a third-party script
   added to the public site can never run inside the admin or its sign-in page. */
export async function SiteChrome({ children, lang }: { children: React.ReactNode; lang: string }) {
  if (!isLocale(lang)) return <>{children}</>;
  const dict = getDictionary(lang);
  const [nav, rawSettings, seo, aiCfg, theme, code] = await Promise.all([getNav(), getSettings(), getSeo(), getAIConfig(), getTheme(), siteSnippets()]);
  const lux = theme.preset === "forest-lux";
  const locales = lux ? await getActiveLocales() : [];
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
        {/* 4.0 code snippets (Code snippets in the admin): site-wide ones in the HTML, the others run by the browser
            on the pages they are for. Public site only: the admin and the editor never run them. */}
        <SnippetCode items={code.site} placement="head" />
        <SnippetCode items={code.site} placement="body-start" />
        {code.scoped.length > 0 && <ScopedSnippets items={code.scoped} />}
        <SeoTags seo={seo} settings={settings} />
        <Analytics />
        <ScrollFx />
        {/* Advanced override (Site info → Custom header/footer): raw HTML fully
            replaces the built-in components. Rendered as <header>/<footer> so
            admin/hide-chrome selectors keep working. */}
        {lux ? (
          // 4.1.2: theme Forest Lux = the KingsPro "lux" design, with its own header and footer (public/lux.css).
          <div className="ep-lux flex flex-1 flex-col">
            {/* eslint-disable-next-line @next/next/no-css-tags -- a static file loaded only for the lux design (public/lux.css) */}
            <link rel="stylesheet" href="/lux.css" precedence="lux" />
            {settings.customHeaderHtml?.trim()
              ? <header dangerouslySetInnerHTML={{ __html: trustedHtml("header", settings.customHeaderHtml, settings.trustedHtmlSig?.header) }} />
              : <LuxHeader locale={lang} dict={dict} nav={nav} settings={settings} locales={locales} />}
            <main className="site-shell flex-1">{children}</main>
            {settings.customFooterHtml?.trim()
              ? <footer dangerouslySetInnerHTML={{ __html: trustedHtml("footer", settings.customFooterHtml, settings.trustedHtmlSig?.footer) }} />
              : <LuxFooter locale={lang} dict={dict} settings={settings} />}
          </div>
        ) : (
          <>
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
          </>
        )}
        {/* 4.1.2: the lux design never had the mobile call/contact bar. */}
        {!lux && (
          <FloatingQuote
            locale={lang}
            phone={settings.phone}
            quoteLabel={dict.nav.quote}
            callLabel={dict.nav.call}
          />
        )}
        {aiCfg.enabled && aiCfg.assistantEnabled && <AssistantWidget locale={lang} brandName={settings.brandName} />}
        {/* Site-wide custom code (Appearance → Custom code). Server-rendered
            into the document, so <script> tags execute normally on load. */}
        {theme.customBodyHtml?.trim() && <div id="ep-custom-code" dangerouslySetInnerHTML={{ __html: trustedHtml("body", theme.customBodyHtml, theme.customBodyHtmlSig) }} />}
        <SnippetCode items={code.site} placement="body-end" />
    </>
  );
}
