import { randomInt } from "node:crypto";
import { StaticHtmlFrame } from "@/components/StaticHtmlFrame";
import { safeHtml } from "@/lib/safe-html";
import { BlockRenderer } from "./BlockRenderer";
import { AbTrack } from "@/components/AbTrack";
import { getSettings, getTheme } from "@/lib/cms-store";
import { getSnippets, hasSnippetTokens, renderSnippets } from "@/lib/snippets-store";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries";
import { pickRawHtml, themeCss } from "@/lib/cms-types";
import type { Block, Page } from "@/lib/cms-types";
import { allBlocks, mapTree } from "@edgepress/core/block-tree";
import { withSections } from "@/lib/section-library";

/** Every block, with the blocks of synced sections attached for rendering (see withSections). */
const everyBlock = (list: Block[]): Block[] => allBlocks(list).flatMap((b) => (b.type === "synced" && Array.isArray(b.data.resolved) ? [b, ...everyBlock(b.data.resolved as Block[])] : [b]));
/** mapTree that also reaches the blocks of attached synced sections. */
const mapEvery = (list: Block[], fn: (b: Block) => Block): Block[] =>
  mapTree(list, (b) => (b.type === "synced" && Array.isArray(b.data.resolved) ? fn({ ...b, data: { ...b.data, resolved: mapEvery(b.data.resolved as Block[], fn) } }) : fn(b)));

/** Expands `[snippet name]` tokens in rawHtml + html/richtext blocks. Loads
 *  the snippet list only when a token actually appears (zero-cost otherwise). */
async function expandSnippets(page: Page): Promise<Page> {
  const richtextHas = (b: Block) => b.type === "richtext" && Object.values((b.data.html as Record<string, string>) ?? {}).some((v) => typeof v === "string" && hasSnippetTokens(v));
  const htmlHas = (b: Block) => b.type === "html" && typeof b.data.code === "string" && hasSnippetTokens(b.data.code);
  const rawHas = page.mode === "html" && (hasSnippetTokens(page.rawHtml ?? "") || Object.values(page.rawHtmlI18n ?? {}).some((v) => typeof v === "string" && hasSnippetTokens(v)));
  if (!rawHas && !everyBlock(page.blocks).some((b) => richtextHas(b) || htmlHas(b))) return page;
  const snippets = await getSnippets();
  return {
    ...page,
    rawHtml: rawHas ? renderSnippets(page.rawHtml ?? "", snippets) : page.rawHtml,
    rawHtmlI18n:
      rawHas && page.rawHtmlI18n
        ? Object.fromEntries(Object.entries(page.rawHtmlI18n).map(([k, v]) => [k, typeof v === "string" ? renderSnippets(v, snippets) : v]))
        : page.rawHtmlI18n,
    blocks: mapEvery(page.blocks, (b) => {
      if (htmlHas(b)) return { ...b, data: { ...b.data, code: renderSnippets(b.data.code as string, snippets) } };
      if (richtextHas(b)) {
        const html = Object.fromEntries(Object.entries((b.data.html as Record<string, string>) ?? {}).map(([k, v]) => [k, typeof v === "string" ? renderSnippets(v, snippets) : v]));
        return { ...b, data: { ...b.data, html } };
      }
      return b;
    }),
  };
}

/**
 * Renders a CMS page in either mode:
 * - "blocks": the block list, in the site design system.
 * - "html": raw imported HTML. Full documents render in an iframe (their own
 *   CSS stays isolated and scripts are disabled); fragments are injected inline. With hideChrome the
 *   site header/footer are hidden so the import is standalone.
 */
/** `edit`: rendered on the editor canvas (selectable blocks, no A/B test, no tracking, inert links). */
/**
 * 4.0: Testimonials set to show customer reviews get the approved ones (verified visits, newest first). With none
 * yet, visitors see nothing and the canvas says so.
 */
async function withReviews(blocks: Block[], locale: Locale, dict: Dictionary, edit: boolean): Promise<Block[]> {
  const wants = (b: Block) => b.type === "testimonials" && b.data.source === "reviews";
  if (!everyBlock(blocks).some(wants)) return blocks;
  const { getApprovedReviews } = await import("@/lib/reviews-store");
  const all = await getApprovedReviews({ limit: 50 });
  const filled = mapEvery(blocks, (b) => {
    if (!wants(b)) return b;
    const list = all.filter((r) => r.rating >= Number(b.data.minRating ?? 1)).slice(0, Math.min(8, Math.max(1, Number(b.data.count ?? 4))));
    const same = (text: string) => ({ en: text, fr: text, [locale]: text });
    const items = list.map((r) => ({ quote: same(r.text), author: r.name, role: same(`${dict.review.verified}${r.service ? ` · ${r.service}` : ""}`), rating: String(r.rating) }));
    return { ...b, data: { ...b.data, items, ...(items.length || !edit ? {} : { emptyNote: "No approved reviews yet: they appear here once you approve them in Appointments › Reviews." }) } };
  });
  return edit ? filled : filled.filter((b) => !(wants(b) && !(b.data.items as unknown[]).length));
}

/** 4.0: the Google reviews block gets the place's rating and reviews (or only its review link); hidden without a Place ID. */
async function withGoogle(blocks: Block[], edit: boolean): Promise<Block[]> {
  const wants = (b: Block) => b.type === "googleReviews";
  if (!everyBlock(blocks).some(wants)) return blocks;
  const { googlePlace } = await import("@/lib/google-places");
  const place = await googlePlace();
  const filled = mapEvery(blocks, (b) => (wants(b) ? { ...b, data: { ...b.data, place, ...(place || !edit ? {} : { emptyNote: "Add your Google Place ID in Appointments › Settings › Google Business: until then this block is not shown." }) } } : b));
  return edit ? filled : filled.filter((b) => !(wants(b) && !b.data.place));
}

export async function PageView({ page: rawPage, locale, dict, edit }: { page: Page; locale: Locale; dict: Dictionary; edit?: boolean }) {
  // 4.0: synced sections bring their blocks (the canvas shows their working copies).
  const withSynced = rawPage.mode === "html" ? rawPage : { ...rawPage, blocks: await withGoogle(await withReviews(await withSections(rawPage.blocks ?? [], { mode: "attach", draft: !!edit }), locale, dict, !!edit), !!edit) };
  const page = await expandSnippets(withSynced);
  if (page.mode === "html") {
    const raw = pickRawHtml(page, locale);
    const isDocument = /<html[\s>]|<!doctype/i.test(raw);
    // Separate theme from content: a full-doc Custom-HTML page renders in an
    // isolated iframe that can't see the site's /theme.css, so its own CSS could
    // never react to the CMS Appearance settings. Inject the CMS theme variables
    // (:root{--color-*}) into the document so the page's CSS can reference them
    // (e.g. --mint: var(--color-accent)) and the CMS actually drives the design.
    // Fragments already inherit the site theme via the surrounding chrome.
    // Links open in the whole window (a page of the site, not the site inside its own frame), unless the
    // document sets its own target.
    const base = /<base\b/i.test(raw) ? "" : '<base target="_top">';
    const themeVars = `<style id="ep-theme-vars">${themeCss(await getTheme())}</style>`;
    const withBase = base && /<head\b[^>]*>/i.test(raw) ? raw.replace(/<head\b[^>]*>/i, (head) => head + base) : base + raw;
    const doc = isDocument
      ? withBase.includes("</head>")
        ? withBase.replace("</head>", `${themeVars}</head>`)
        : themeVars + withBase
      : raw;
    return (
      <>
        {page.hideChrome && (
          <style dangerouslySetInnerHTML={{ __html: "header,footer{display:none!important} main{margin:0!important}" }} />
        )}
        {isDocument ? (
          <StaticHtmlFrame
            links={!edit}
            forms={!!page.htmlForms}
            scripts={!!page.htmlScripts}
            html={doc}
            title={page.title[locale] || page.slug}
            className={page.hideChrome ? "block h-screen w-full border-0" : "block h-[calc(100vh-4.75rem)] w-full border-0"}
          />
        ) : (
          <div dangerouslySetInnerHTML={{ __html: safeHtml(raw) }} />
        )}
      </>
    );
  }
  const settings = await getSettings();

  // A/B headline test: pick a variant, override the first hero/header title.
  let blocks = page.blocks;
  let ab: { variant: number } | null = null;
  const headlines = page.ab?.headlines?.filter((h) => h.trim());
  if (headlines && headlines.length >= 2 && !edit) {
    const variant = randomInt(headlines.length);
    ab = { variant };
    let done = false;
    blocks = page.blocks.map((b: Block) => {
      if (done || (b.type !== "hero" && b.type !== "header")) return b;
      done = true;
      const title = { ...(b.data.title as Record<string, string> | undefined), [locale]: headlines[variant] };
      return { ...b, data: { ...b.data, title } };
    });
  }

  return (
    <>
      {ab && <AbTrack slug={page.slug} variant={ab.variant} />}
      <BlockRenderer blocks={blocks} locale={locale} dict={dict} settings={settings} first pageDate={page.updatedAt} pageId={page.id} edit={edit} />
    </>
  );
}
