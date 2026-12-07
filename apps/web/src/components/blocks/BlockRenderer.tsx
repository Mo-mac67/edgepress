import { safeHtml } from "@/lib/safe-html";
import Image from "next/image";
import Link from "next/link";
import { BeforeAfterSlider } from "@/components/BeforeAfterSlider";
import { BookingWidget } from "@/components/BookingWidget";
import { Slideshow } from "@/components/Slideshow";
import { YouTubeFeed } from "@/components/YouTubeFeed";
import { Icon, type IconName } from "@/components/Icon";
import { NewsletterSignup } from "@/components/NewsletterSignup";
import { PayButton } from "@/components/PayButton";
import { GiftCardForm } from "@/components/GiftCardForm";
import { giftAmounts } from "@/lib/giftcard-block";
import { QuoteForm } from "@/components/QuoteForm";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries";
import { embedSrc, tx, type Block, type SiteSettings } from "@/lib/cms-types";
import { blockStyleCss, safeAnchor, safeBlockId } from "@edgepress/core/block-style";
import { columnsOf } from "@edgepress/core/block-tree";
import { scopeCss } from "@edgepress/core/css-scope";
import { getForm } from "@/lib/forms-store";
import { SiteForm, type PublicField } from "@/components/blocks/SiteForm";
import { Tabs } from "@/components/blocks/Tabs";
import { socialUrl } from "@/lib/social-url";
import { LegacyBlock, isLegacyBlock } from "@/components/blocks/LegacyBlocks";

export function href(raw: string, locale: Locale): string {
  if (!raw) return `/${locale}`;
  if (/^https?:\/\//.test(raw) || raw.startsWith("mailto:") || raw.startsWith("tel:")) return raw;
  const clean = raw.replace(/^\//, "");
  return `/${locale}${clean ? `/${clean}` : ""}`;
}

export function Img({ src, alt, className, sizes, priority }: { src: string; alt: string; className?: string; sizes?: string; priority?: boolean }) {
  if (!src) return <div className="h-full w-full bg-brand-soft" />;
  return <Image src={src} alt={alt} fill sizes={sizes ?? "100vw"} priority={priority} className={className ?? "object-cover"} />;
}

export function BlockRenderer({
  blocks,
  locale,
  dict,
  settings,
  first,
  pageDate,
  pageId,
  edit,
  textEdit,
}: {
  blocks: Block[];
  locale: Locale;
  dict: Dictionary;
  settings: SiteSettings;
  first?: boolean;
  /** Page updatedAt — used as uploadDate in VideoObject structured data. */
  pageDate?: string;
  /** Page id — payment blocks reference it so prices are read server-side. */
  pageId?: string;
  /** Canvas mode: tag blocks and text with data-ep-* so the editor can select and edit them on the page. */
  edit?: boolean;
  /** 4.0, inside a synced section on the canvas: text is editable in place, blocks are not selectable one by one. */
  textEdit?: boolean;
}) {
  return (
    <>
      {blocks.map((block, i) => {
        const props = { block, locale, dict, settings, priority: first && i === 0, pageDate, pageId, edit, textEdit };
        const node = block.type === "columns" ? <ColumnsView {...props} /> : <BlockView {...props} />;
        // A block with design settings (or any block on the canvas) gets a wrapper its scoped style targets.
        // A plain block-level div does not change full-bleed layout; blocks without settings render bare.
        const css = blockStyleCss(block, edit);
        const anchor = safeAnchor(block.style?.anchor);
        if (!edit && !css && !anchor) return <BlockFragment key={block.id}>{node}</BlockFragment>;
        return (
          <div key={block.id} data-ep-s={safeBlockId(block.id)} id={anchor} {...(edit ? { "data-ep-block-id": block.id, "data-ep-type": block.type } : {})}>
            {css && <style dangerouslySetInnerHTML={{ __html: css }} />}
            {node}
          </div>
        );
      })}
    </>
  );
}
const BlockFragment = ({ children }: { children: React.ReactNode }) => <>{children}</>;

/** Blocks side by side; columns stack on mobile (or on tablet and mobile). Inner blocks lose their own page
 *  margins (globals.css: .ep-col) so they line up inside the column. */
function ColumnsView({ block, locale, dict, settings, pageDate, pageId, edit, textEdit }: { block: Block; locale: Locale; dict: Dictionary; settings: SiteSettings; priority?: boolean; pageDate?: string; pageId?: string; edit?: boolean; textEdit?: boolean }) {
  const d = block.data;
  const cols = columnsOf(block);
  const layout = /^[1-3](-[1-3]){1,3}$/.test(String(d.layout)) ? String(d.layout) : "1-1";
  const tracks = layout.split("-").slice(0, cols.length || 2).map((n) => `minmax(0,${n}fr)`).join(" ");
  const gap = ({ s: "1rem", m: "2rem", l: "3.5rem" } as Record<string, string>)[String(d.gap)] ?? "2rem";
  const valign = ({ start: "start", center: "center", end: "end" } as Record<string, string>)[String(d.valign)] ?? "start";
  const stackAt = d.stack === "tablet" ? "1023.98px" : "767.98px";
  const id = safeBlockId(block.id);
  // "Last column first when stacked": on narrow screens the order flips, so a picture on the right can lead.
  const reverse = d.reverse ? `[data-ep-cols="${id}"]>.ep-col{order:calc(var(--i)*-1)}` : "";
  const css = `[data-ep-cols="${id}"]{display:grid;grid-template-columns:${tracks};gap:${gap};align-items:${valign}}@media (max-width:${stackAt}){[data-ep-cols="${id}"]{grid-template-columns:minmax(0,1fr)}${reverse}}`;
  return (
    <section className="bg-surface">
      <div className="container-page py-10">
        <style dangerouslySetInnerHTML={{ __html: css }} />
        <div data-ep-cols={id}>
          {cols.map((c, i) => (
            <div key={i} className="ep-col min-w-0" style={{ ["--i" as string]: i }} {...(edit ? { "data-ep-col": String(i), "data-ep-parent": block.id } : {})}>
              <BlockRenderer blocks={c.blocks} locale={locale} dict={dict} settings={settings} pageDate={pageDate} pageId={pageId} edit={edit} textEdit={textEdit} />
              {edit && c.blocks.length === 0 && <div data-ep-empty-col="" className="grid min-h-24 place-items-center rounded-lg border-2 border-dashed border-line text-sm text-ink-soft">Empty column</div>}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/**
 * JSON-LD VideoObject for embedded YouTube videos, so Google can show video
 * rich results for project videos. Thumbnail/embed URLs are derived from the
 * video id; uploadDate comes from the page's updatedAt.
 */
function VideoLd({ url, name, description, uploadDate }: { url: string; name?: string; description?: string; uploadDate?: string }) {
  const m = (url ?? "").match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{6,})/);
  if (!m) return null;
  const id = m[1];
  const ld = {
    "@context": "https://schema.org",
    "@type": "VideoObject",
    name: name || "Project video",
    description: description || name || "Construction project video",
    thumbnailUrl: [`https://i.ytimg.com/vi/${id}/maxresdefault.jpg`, `https://i.ytimg.com/vi/${id}/hqdefault.jpg`],
    embedUrl: `https://www.youtube.com/embed/${id}`,
    contentUrl: `https://www.youtube.com/watch?v=${id}`,
    ...(uploadDate ? { uploadDate } : {}),
  };
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, "\\u003c") }} />;
}

/**
 * Faint accent-tinted grid used on dark bands (hero, CTA). Uses color-mix so
 * it always matches whatever accent color the active theme sets — no
 * hardcoded hue.
 */
export function AccentGrid() {
  return (
    <div
      className="absolute inset-0 opacity-[0.18] [mask-image:linear-gradient(90deg,#000_0%,transparent_70%)]"
      style={{
        backgroundImage:
          "linear-gradient(color-mix(in srgb, var(--color-accent) 22%, transparent) 1px, transparent 1px), linear-gradient(90deg, color-mix(in srgb, var(--color-accent) 18%, transparent) 1px, transparent 1px)",
        backgroundSize: "84px 84px",
      }}
    />
  );
}

const SOCIAL_ICON: Record<string, IconName> = {
  facebook: "facebook", instagram: "instagram", linkedin: "linkedin", youtube: "youtube", x: "x-logo", tiktok: "tiktok", whatsapp: "whatsapp",
  telegram: "telegram", pinterest: "pinterest", email: "mail", phone: "phone", website: "globe",
};
const SOCIAL_LABEL: Record<string, string> = {
  facebook: "Facebook", instagram: "Instagram", linkedin: "LinkedIn", youtube: "YouTube", x: "X", tiktok: "TikTok", whatsapp: "WhatsApp",
  telegram: "Telegram", pinterest: "Pinterest", email: "Email", phone: "Phone", website: "Website",
};
/** A form from Forms in the page (3.8). Loaded on the server; the visitor's browser posts to /api/forms/<slug>. */
async function FormBlock({ slug, dict, edit }: { slug: string; dict: Dictionary; edit?: boolean }) {
  const form = slug ? await getForm(slug).catch(() => null) : null;
  if (!form) return <p className="text-center text-sm text-ink-soft">{edit ? (slug ? `No form "${slug}" in Forms.` : "Choose a form in the block settings.") : dict.blocks.noForm}</p>;
  const fields: PublicField[] = form.fields.map((f) => ({ key: f.key, label: f.label, type: f.type, required: f.required, placeholder: f.placeholder, options: f.options, pattern: f.pattern, min: f.min, max: f.max, step: f.step, showIf: f.showIf }));
  return <SiteForm slug={form.slug} fields={fields} submitLabel={form.submitLabel} successMessage={form.successMessage} t={dict.forms} />;
}

function BlockView({
  block,
  locale,
  dict,
  settings,
  priority,
  pageDate,
  pageId,
  edit,
  textEdit,
}: {
  block: Block;
  locale: Locale;
  dict: Dictionary;
  settings: SiteSettings;
  priority?: boolean;
  pageDate?: string;
  pageId?: string;
  edit?: boolean;
  textEdit?: boolean;
}) {
  const d = block.data;
  const t = (k: string) => tx(d[k], locale);
  // Inline-edit tag: mark a text element as editable for a given field path.
  // `path` is a field key ("title") or a nested item path ("items.0.title").
  // Returns nothing outside edit mode, so normal renders are untouched.
  const ed = (path: string, rich = false): Record<string, string> =>
    edit || textEdit ? { "data-ep-b": block.id, "data-ep-f": path, ...(rich ? { "data-ep-rich": "1" } : {}) } : {};

  // 4.1.2: sections of sites made before EdgePress (KingsPro), drawn with their original markup.
  if (isLegacyBlock(block.type)) return <LegacyBlock block={block} locale={locale} dict={dict} settings={settings} />;
  switch (block.type) {
    case "slideshow": {
      const images = ((d.images as { image?: string }[]) ?? []).map((it) => it.image ?? "").filter(Boolean);
      const hasButton = !!(t("buttonLabel") && d.buttonHref);
      const certLogos = ((d.certLogos as { image?: string; label?: string; href?: string }[]) ?? []).filter((l) => l.image);
      const brand = settings.brandName.replace(/\.ca$/i, "");
      const brandMain = brand.replace(/pro$/i, "");
      const brandAccent = brand.slice(brandMain.length);
      return (
        <section className="relative isolate flex h-[100svh] items-center justify-center overflow-hidden bg-brand-dark text-white">
          <Slideshow
            images={images}
            priorityFirst={priority}
            overlay={
              <>
                {/* Slogan — centered, elegant, faded softly into the photo. */}
                {t("title") && (
                  <div className="pointer-events-none absolute inset-0 z-[2] flex items-center justify-center px-6">
                    <h1 className="hero-slogan max-w-4xl text-center font-display text-4xl font-light italic leading-[1.06] tracking-tight text-white drop-shadow-[0_2px_20px_rgba(0,0,0,0.45)] sm:text-6xl md:text-7xl">
                      {t("title")}
                    </h1>
                  </div>
                )}
                {/* Bottom bar: animated brand + certification seals (left), CTA (right). */}
                <div className="absolute inset-x-0 bottom-0 z-[2] pb-9 md:pb-12">
                  <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-6 px-6 md:px-10 lg:px-16">
                    <div>
                      <span className="hero-brand font-sans text-[1.65rem] font-semibold uppercase leading-none tracking-[0.14em] text-white md:text-3xl">
                        {brandMain}
                        <span className="text-accent">{brandAccent}</span>
                      </span>
                      {certLogos.length > 0 && (
                        <div className="mt-4 flex flex-wrap items-center gap-3">
                          {certLogos.map((l, i) => {
                            const badge = (
                              <span className="flex h-[3.4rem] items-center justify-center rounded bg-surface/95 px-3.5 shadow-sm md:h-[4rem]">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={l.image} alt={l.label ?? ""} className="h-[1.9rem] w-auto object-contain md:h-[2.35rem]" />
                              </span>
                            );
                            return (
                              <span key={i} className="hero-cert" style={{ animationDelay: `${3.7 + i * 0.14}s` }}>
                                {l.href ? (
                                  <a href={l.href} target="_blank" rel="noopener noreferrer">
                                    {badge}
                                  </a>
                                ) : (
                                  badge
                                )}
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </div>
                    {hasButton && (
                      <Link
                        href={href(d.buttonHref as string, locale)}
                        className="hero-cta group inline-flex items-center gap-4 text-xs font-semibold uppercase tracking-[0.2em] text-white hover:text-accent"
                      >
                        {t("buttonLabel")}
                        <span className="h-px w-10 bg-current transition-all duration-300 group-hover:w-16" />
                      </Link>
                    )}
                  </div>
                </div>
              </>
            }
          />
        </section>
      );
    }

    case "hero": {
      const hasButtons = !!(t("primaryLabel") || t("secondaryLabel"));
      const video = (d.video as string) ?? "";
      const image = (d.image as string) ?? "";
      // Full-bleed, bottom-anchored composition: most of the frame stays pure
      // photography (only a bottom scrim, no left-right box), text sits low
      // and quiet. Landing sections get near-full-viewport height; inner
      // "page hero" variants (no buttons) are considerably shorter.
      const heightCls = hasButtons ? "min-h-[88vh]" : "min-h-[46vh]";
      return (
        <section data-ep-hero="" className={`relative isolate flex ${heightCls} items-end overflow-hidden bg-brand-dark text-white`}>
          <div className="absolute inset-0 -z-10">
            {video ? (
              <video
                src={video}
                poster={image || undefined}
                autoPlay
                muted
                loop
                playsInline
                preload="metadata"
                className="absolute inset-0 h-full w-full object-cover"
              />
            ) : (
              // A gentle translate-only drift (never a zoom) keeps the real
              // photo quietly alive without competing for attention.
              <div className="hero-drift absolute inset-0">
                <Img src={image} alt={t("title")} priority={priority} className="object-cover object-[68%_28%]" />
              </div>
            )}
            {/* Bottom-only scrim — the rest of the photo stays unobstructed. */}
            <div className="absolute inset-0 bg-gradient-to-t from-brand-dark via-brand-dark/25 to-transparent" />
            <div className="hero-vignette absolute inset-0" />
            <div className="hero-grain absolute inset-0" />
          </div>
          <div className="container-page relative w-full pb-14 pt-24 md:pb-20">
            <div className="max-w-3xl">
              {!!d.stars && <div className="mb-3 tracking-[3px] text-accent">★★★★★</div>}
              <div className="rule-accent mb-4" />
              {t("eyebrow") && (
                <span {...ed("eyebrow")} className="text-xs font-extrabold uppercase tracking-[0.12em] text-accent">{t("eyebrow")}</span>
              )}
              <h1
                {...ed("title")}
                className={`mt-4 max-w-[720px] font-display font-extrabold leading-[0.98] tracking-[-0.03em] ${
                  hasButtons ? "text-4xl md:text-6xl" : "text-3xl md:text-5xl"
                }`}
              >
                {t("title")}
              </h1>
              {t("subtitle") && <p {...ed("subtitle")} className="mt-5 max-w-xl text-base leading-relaxed text-white/80 md:text-lg">{t("subtitle")}</p>}
              {hasButtons && (
                <div className="mt-8 flex flex-wrap items-center gap-x-7 gap-y-3">
                  {t("primaryLabel") && (
                    <Link href={href(d.primaryHref as string, locale)} className="btn-primary">
                      {t("primaryLabel")}
                      <Icon name="arrow-right" size={16} />
                    </Link>
                  )}
                  {t("secondaryLabel") && (
                    <Link
                      href={href(d.secondaryHref as string, locale)}
                      className="group inline-flex items-center gap-2 text-sm font-bold uppercase tracking-[0.08em] text-white/85 hover:text-white"
                    >
                      {t("secondaryLabel")}
                      <Icon name="arrow-right" size={14} className="transition-transform group-hover:translate-x-1" />
                    </Link>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>
      );
    }

    case "header":
      if ((d.align as string) === "left") {
        // Reference "section head": title left, lead paragraph right, baseline-aligned.
        return (
          <section className="bg-surface">
            <div className="container-page grid items-end gap-4 pt-16 md:grid-cols-[minmax(0,1fr)_minmax(280px,440px)] md:gap-10">
              <div>
                {t("eyebrow") && <span {...ed("eyebrow")} className="eyebrow">{t("eyebrow")}</span>}
                <h2 {...ed("title")} className="section-title mt-2">{t("title")}</h2>
              </div>
              {t("subtitle") && <p {...ed("subtitle")} className="text-[1.05rem] leading-relaxed text-ink-soft md:pb-1.5">{t("subtitle")}</p>}
            </div>
          </section>
        );
      }
      return (
        <section className="bg-surface">
          <div className="container-page pt-16 text-center">
            <div className="mx-auto max-w-2xl">
              {t("eyebrow") && <span {...ed("eyebrow")} className="eyebrow">{t("eyebrow")}</span>}
              <h2 {...ed("title")} className="section-title mt-3">{t("title")}</h2>
              {t("subtitle") && <p {...ed("subtitle")} className="mt-4 text-ink-soft">{t("subtitle")}</p>}
            </div>
          </div>
        </section>
      );

    case "richtext":
      return (
        <section className="bg-surface">
          <div
            {...ed("html", true)}
            className="container-page prose max-w-3xl py-8 prose-headings:font-display prose-headings:text-heading prose-a:text-accent-dark"
            dangerouslySetInnerHTML={{ __html: safeHtml(t("html")) }}
          />
        </section>
      );

    case "image":
      return (
        <section className="bg-surface">
          <div className="container-page py-8">
            <div data-ep-media="" className={`relative aspect-[16/9] overflow-hidden ${d.rounded ? "ch-lg" : "ch"}`}>
              <Img src={d.image as string} alt={t("caption")} sizes="100vw" />
            </div>
            {t("caption") && <p className="mt-3 text-center text-sm text-ink-soft">{t("caption")}</p>}
          </div>
        </section>
      );

    case "imageText": {
      const bullets = (d.bullets as { text: unknown }[]) ?? [];
      return (
        <section className="bg-surface">
          <div className="container-page grid items-center gap-10 py-16 lg:grid-cols-2">
            {/* 4.0: on phones the picture comes first, or the text when "textFirst" is on. */}
            <div data-ep-media="" className={`relative aspect-[4/3] overflow-hidden ch-lg ${d.flip ? "lg:order-2" : ""} ${d.textFirst ? "order-2 lg:order-none" : ""}`}>
              <Img src={d.image as string} alt={t("title")} sizes="(max-width:1024px) 100vw, 50vw" />
            </div>
            <div>
              {t("eyebrow") && <span className="eyebrow"><i aria-hidden="true" className="inline-block h-[2px] w-6 bg-accent" />{t("eyebrow")}</span>}
              <h2 {...ed("title")} className="section-title mt-3">{t("title")}</h2>
              {t("body") && <p {...ed("body")} className="mt-4 whitespace-pre-line text-ink-soft">{t("body")}</p>}
              {bullets.length > 0 && (
                <ul className="mt-6 grid gap-3 sm:grid-cols-2">
                  {bullets.map((it, i) => (
                    <li key={i} className="flex items-start gap-2.5 text-sm">
                      <Icon name="check" size={18} className="mt-0.5 shrink-0 text-accent-dark" />
                      <span className="text-ink">{tx(it.text, locale)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {t("linkLabel") && d.linkHref ? (
                <a
                  href={href(d.linkHref as string, locale)}
                  target={/^https?:\/\//.test(d.linkHref as string) ? "_blank" : undefined}
                  rel={/^https?:\/\//.test(d.linkHref as string) ? "noopener noreferrer" : undefined}
                  className="mt-7 inline-flex items-center gap-2.5 text-xs font-semibold uppercase tracking-[0.18em] text-accent-dark hover:text-heading"
                >
                  {/^https?:\/\/(www\.)?linkedin/.test(d.linkHref as string) && <Icon name="linkedin" size={17} />}
                  {t("linkLabel")}
                  <Icon name="arrow-right" size={15} />
                </a>
              ) : null}
            </div>
          </div>
        </section>
      );
    }

    case "cards": {
      const items = (d.items as { icon?: string; title: unknown; text: unknown }[]) ?? [];
      return (
        <section className="bg-cream">
          <div className="container-page py-16">
            {(t("title") || t("subtitle")) && (
              <div className="mx-auto mb-10 max-w-2xl text-center">
                {t("title") && <h2 {...ed("title")} className="section-title">{t("title")}</h2>}
                {t("subtitle") && <p {...ed("subtitle")} className="mt-4 text-ink-soft">{t("subtitle")}</p>}
              </div>
            )}
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((it, i) => (
                <div key={i} className="card p-6">
                  <span className="grid h-11 w-11 place-items-center ch-sm bg-brand-soft text-heading">
                    <Icon name={(it.icon as IconName) || "check"} size={22} />
                  </span>
                  <h3 {...ed(`items.${i}.title`)} className="mt-4 font-display font-bold text-heading">{tx(it.title, locale)}</h3>
                  <p {...ed(`items.${i}.text`)} className="mt-1.5 text-sm leading-relaxed text-ink-soft">{tx(it.text, locale)}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      );
    }

    case "stats": {
      const items = (d.items as { value: string; label: unknown }[]) ?? [];
      const cols = items.length >= 5 ? "md:grid-cols-5" : "md:grid-cols-4";
      if (d.raised) {
        // Signature raised white card overlapping the section above. Negative
        // top margin (not transform) so no phantom gap is left in the flow.
        return (
          <section className="relative z-10">
            <div className="container-page">
              <div className={`grid grid-cols-2 bg-surface shadow-[0_24px_60px_rgba(15,20,25,0.14)] md:-mt-[66px] md:divide-x md:divide-line ${cols}`}>
                {items.map((it, i) => (
                  <div key={i} className="border-b border-line px-5 py-7 text-center last:border-b-0 md:border-b-0">
                    <p className="font-display text-[2rem] font-extrabold leading-none text-heading">{it.value}</p>
                    <p className="mt-2 text-[13px] text-ink-soft">{tx(it.label, locale)}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>
        );
      }
      return (
        <section className="border-y border-line bg-surface">
          <div className={`container-page grid grid-cols-2 gap-6 py-10 ${cols}`}>
            {items.map((it, i) => (
              <div key={i} className="text-center">
                <p className="font-display text-3xl font-extrabold text-heading md:text-4xl">{it.value}</p>
                <p className="mt-1 text-sm text-ink-soft">{tx(it.label, locale)}</p>
              </div>
            ))}
          </div>
        </section>
      );
    }

    case "beforeAfter": {
      const before = (d.beforeImage as string) ?? "";
      const after = (d.afterImage as string) ?? "";
      if (!before && !after) return null;
      return (
        <section className="relative shadow-[inset_0_18px_30px_-24px_rgba(15,20,25,0.5),inset_0_-18px_30px_-24px_rgba(15,20,25,0.5)]">
          <BeforeAfterSlider
            before={before}
            after={after}
            beforeLabel={t("beforeLabel") || "Before"}
            afterLabel={t("afterLabel") || "After"}
          />
        </section>
      );
    }

    case "youtubeFeed": {
      const channelId = ((d.channelId as string) ?? "").trim();
      if (!channelId) return null;
      const count = Number(d.count ?? 3) || 3;
      return (
        <section className="bg-sand">
          <div className="container-page py-16">
            {(t("title") || t("subtitle")) && (
              <div className="mb-10 max-w-2xl">
                {t("title") && <h2 {...ed("title")} className="section-title">{t("title")}</h2>}
                {t("subtitle") && <p {...ed("subtitle")} className="mt-4 text-ink-soft">{t("subtitle")}</p>}
              </div>
            )}
            <YouTubeFeed channelId={channelId} count={count} locale={locale} channelUrl={settings.social.youtube || undefined} />
          </div>
        </section>
      );
    }

    case "featuredProject": {
      const video = embedSrc((d.videoUrl as string) ?? "");
      const hasLink = !!(t("ctaLabel") && d.href);
      return (
        <section className="relative isolate overflow-hidden bg-brand-dark text-white">
          {video && <VideoLd url={d.videoUrl as string} name={t("title")} description={t("body")} uploadDate={pageDate} />}
          <AccentGrid />
          <div className="container-page relative py-16 md:py-20">
            <div className="grid items-center gap-8 lg:grid-cols-[1.15fr_1fr] lg:gap-12">
              <div className="relative aspect-video overflow-hidden ch-lg shadow-2xl">
                {video ? (
                  <iframe
                    src={video.src}
                    title={t("title")}
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                    className="absolute inset-0 h-full w-full"
                  />
                ) : (
                  <Img src={d.image as string} alt={t("title")} sizes="(max-width:1024px) 100vw, 60vw" priority={priority} />
                )}
              </div>
              <div>
                {t("statusLabel") && (
                  <span className="inline-flex items-center gap-2.5 rounded-full border border-accent/40 bg-accent/10 px-4 py-1.5 text-xs font-semibold uppercase tracking-[0.16em] text-accent">
                    <span className="relative flex h-2 w-2">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent opacity-75" />
                      <span className="relative inline-flex h-2 w-2 rounded-full bg-accent" />
                    </span>
                    {t("statusLabel")}
                  </span>
                )}
                <h2 {...ed("title")} className="section-title mt-5 text-white">{t("title")}</h2>
                {t("location") && (
                  <p className="mt-2 flex items-center gap-2 text-sm text-white/60">
                    <Icon name="map-pin" size={16} className="text-accent" />
                    {t("location")}
                  </p>
                )}
                {t("body") && <p {...ed("body")} className="mt-5 max-w-xl whitespace-pre-line leading-relaxed text-white/75">{t("body")}</p>}
                {hasLink && (
                  <Link
                    href={href(d.href as string, locale)}
                    className="group mt-7 inline-flex items-center gap-3 text-xs font-semibold uppercase tracking-[0.2em] text-white hover:text-accent"
                  >
                    {t("ctaLabel")}
                    <span className="h-px w-10 bg-current transition-all duration-300 group-hover:w-16" />
                  </Link>
                )}
              </div>
            </div>
          </div>
        </section>
      );
    }

    case "steps": {
      const items = (d.items as { step: string; title: unknown; text: unknown }[]) ?? [];
      const cols = items.length >= 5 ? "lg:grid-cols-5" : items.length === 4 ? "lg:grid-cols-4" : items.length === 2 ? "lg:grid-cols-2" : "lg:grid-cols-3";
      return (
        <section className="bg-sand">
          <div className="container-page py-16">
            {(t("title") || t("subtitle")) && (
              <div className="mx-auto mb-10 max-w-2xl text-center">
                {t("title") && <h2 {...ed("title")} className="section-title">{t("title")}</h2>}
                {t("subtitle") && <p {...ed("subtitle")} className="mt-4 text-ink-soft">{t("subtitle")}</p>}
              </div>
            )}
            <div className={`grid gap-4 md:grid-cols-2 ${cols}`}>
              {items.map((it, i) => (
                <div key={i} className="grid grid-cols-[58px_1fr] gap-4 border border-line bg-surface p-5 ch">
                  <span className="grid h-[58px] w-[58px] place-items-center bg-brand font-display text-lg font-black text-accent">
                    {it.step}
                  </span>
                  <div>
                    <h3 {...ed(`items.${i}.title`)} className="font-display text-lg font-bold tracking-[-0.02em] text-heading">{tx(it.title, locale)}</h3>
                    <p {...ed(`items.${i}.text`)} className="mt-1.5 text-sm leading-relaxed text-ink-soft">{tx(it.text, locale)}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      );
    }

    case "gallery": {
      const items = (d.items as { image: string; title: unknown; caption: unknown; href?: string }[]) ?? [];
      const hasHead = !!(t("title") || t("subtitle"));
      // Stable anchor id from the English title so footer/deep links land on the
      // right card (e.g. /services#kitchen-renovations), independent of locale.
      const anchorId = (title: unknown) => {
        const en = title && typeof title === "object" ? ((title as { en?: string }).en ?? "") : String(title ?? "");
        return en.toLowerCase().replace(/&/g, " ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
      };
      // Column count follows the item count so no row is left with an orphan.
      const cols = items.length % 4 === 0 ? "lg:grid-cols-4" : items.length === 2 ? "lg:grid-cols-2" : "lg:grid-cols-3";
      return (
        <section className="bg-surface">
          <div className={`container-page ${hasHead ? "py-16" : "pt-10 pb-16"}`}>
            {hasHead && (
              <div className="mx-auto mb-10 max-w-2xl text-center">
                {t("title") && <h2 {...ed("title")} className="section-title">{t("title")}</h2>}
                {t("subtitle") && <p {...ed("subtitle")} className="mt-4 text-ink-soft">{t("subtitle")}</p>}
              </div>
            )}
            <div className={`grid gap-6 sm:grid-cols-2 ${cols}`}>
              {items.map((it, i) => {
                const inner = (
                  <>
                    <div data-ep-media="" className="relative aspect-[4/3] overflow-hidden">
                      <Img src={it.image} alt={tx(it.title, locale)} sizes="(max-width:768px) 100vw, 25vw" className="object-cover transition duration-700 group-hover:scale-[1.06]" />
                      <div className="absolute inset-0 bg-gradient-to-t from-brand-dark/45 to-transparent opacity-0 transition-opacity duration-500 group-hover:opacity-100" />
                      <span className="absolute left-0 top-0 bg-brand px-3 py-1.5 font-display text-sm font-black text-accent">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                    </div>
                    <div className="p-5">
                      <h3 {...ed(`items.${i}.title`)} className="font-display text-lg font-bold tracking-[-0.02em] text-heading">{tx(it.title, locale)}</h3>
                      {tx(it.caption, locale) && <p {...ed(`items.${i}.caption`)} className="mt-1.5 text-sm leading-relaxed text-ink-soft">{tx(it.caption, locale)}</p>}
                      {it.href && (
                        <span className="mt-3.5 inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-[0.1em] text-accent-dark opacity-0 transition-opacity duration-300 group-hover:opacity-100">
                          {locale === "fr" ? "Voir le projet" : "View project"} <Icon name="arrow-right" size={14} />
                        </span>
                      )}
                    </div>
                  </>
                );
                return it.href ? (
                  <Link key={i} href={href(it.href, locale)} id={anchorId(it.title)} className="tile group card relative block scroll-mt-28 bg-surface">
                    {inner}
                  </Link>
                ) : (
                  <article key={i} id={anchorId(it.title)} className="tile group card relative scroll-mt-28 bg-surface">
                    {inner}
                  </article>
                );
              })}
            </div>
          </div>
        </section>
      );
    }

    case "testimonials": {
      const items = (d.items as { quote: unknown; author: string; role: unknown; rating?: string }[]) ?? [];
      // Review structured data — only when explicitly enabled (real reviews).
      const rated = items.filter((it) => Number(it.rating) >= 1);
      const reviewLd =
        d.showSchema && rated.length > 0
          ? {
              "@context": "https://schema.org",
              "@type": "Organization",
              name: settings.brandName,
              review: rated.map((it) => ({
                "@type": "Review",
                author: { "@type": "Person", name: it.author || "Client" },
                reviewBody: tx(it.quote, locale),
                reviewRating: { "@type": "Rating", ratingValue: Number(it.rating), bestRating: 5 },
              })),
              aggregateRating: {
                "@type": "AggregateRating",
                ratingValue: (rated.reduce((s, it) => s + Number(it.rating), 0) / rated.length).toFixed(1),
                reviewCount: rated.length,
                bestRating: 5,
              },
            }
          : null;
      return (
        <section className="bg-sand">
          {reviewLd && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(reviewLd).replace(/</g, "\\u003c") }} />}
          <div className="container-page py-16">
            {(t("title") || t("subtitle")) && (
              <div className="mx-auto mb-10 max-w-2xl text-center">
                <span className="eyebrow">★★★★★</span>
                {t("title") && <h2 {...ed("title")} className="section-title mt-3">{t("title")}</h2>}
                {t("subtitle") && <p {...ed("subtitle")} className="mt-4 text-ink-soft">{t("subtitle")}</p>}
              </div>
            )}
            {typeof d.emptyNote === "string" && <p className="mx-auto max-w-xl rounded-lg border-2 border-dashed border-line p-6 text-center text-sm text-ink-soft">{d.emptyNote}</p>}
            <div className="grid gap-6 md:grid-cols-2">
              {items.map((it, i) => (
                <figure key={i} className="card flex flex-col p-7 shadow-sm">
                  {d.source === "reviews" && Number(it.rating) >= 1
                    ? <p className="text-xl tracking-[0.15em] text-accent" aria-label={`${Number(it.rating)} / 5`}>{"★".repeat(Number(it.rating))}<span className="text-line">{"★".repeat(5 - Number(it.rating))}</span></p>
                    : <Icon name="quote" size={30} className="text-accent" />}
                  <blockquote className="mt-4 flex-1 text-[1.02rem] leading-relaxed text-ink">“<span {...(d.source === "reviews" ? {} : ed(`items.${i}.quote`))}>{tx(it.quote, locale)}</span>”</blockquote>
                  <figcaption className="mt-6 border-t border-line pt-4">
                    <p className="font-display font-bold text-heading">{it.author}</p>
                    <p {...(d.source === "reviews" ? {} : ed(`items.${i}.role`))} className="text-sm text-ink-soft">{tx(it.role, locale)}</p>
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        </section>
      );
    }

    case "googleReviews": {
      // 4.0: rating and recent reviews from Google (see lib/google-places.ts), credited and linked to Google.
      const place = d.place as { rating?: number; count?: number; mapsUri?: string; reviewUrl: string; reviews: { author: string; authorUri?: string; rating: number; when?: string; text: string }[] } | null | undefined;
      const R = dict.review;
      const reviews = (place?.reviews ?? []).filter((r) => r.rating >= Number(d.minRating ?? 1)).slice(0, Number(d.count ?? 3));
      const stars = (n: number) => <span aria-label={`${n} / 5`}>{"★".repeat(Math.round(n))}<span className="text-line">{"★".repeat(5 - Math.round(n))}</span></span>;
      return (
        <section className="bg-surface">
          <div className="container-page py-16">
            <div className="mx-auto mb-8 max-w-2xl text-center">
              {t("title") && <h2 {...ed("title")} className="section-title">{t("title")}</h2>}
              {place?.rating ? (
                <p className="mt-4 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-ink-soft">
                  <span className="font-display text-3xl font-bold text-heading">{place.rating.toFixed(1)}</span>
                  <span className="text-2xl tracking-[0.1em] text-accent">{stars(place.rating)}</span>
                  {place.count ? <span>{R.googleBased.replace("{n}", String(place.count))}</span> : null}
                </p>
              ) : null}
            </div>
            {typeof d.emptyNote === "string" && <p className="mx-auto max-w-xl rounded-lg border-2 border-dashed border-line p-6 text-center text-sm text-ink-soft">{d.emptyNote}</p>}
            {reviews.length > 0 && (
              <div className="grid gap-6 md:grid-cols-3">
                {reviews.map((r, i) => (
                  <figure key={i} className="card flex flex-col p-6 shadow-sm">
                    <p className="text-lg tracking-[0.1em] text-accent">{stars(r.rating)}</p>
                    <blockquote className="mt-3 line-clamp-[8] flex-1 text-[0.98rem] leading-relaxed text-ink" dir="auto">{r.text}</blockquote>
                    <figcaption className="mt-4 border-t border-line pt-3 text-sm">
                      {r.authorUri ? <a className="font-semibold text-heading hover:underline" href={r.authorUri} target="_blank" rel="noopener noreferrer nofollow">{r.author}</a> : <span className="font-semibold text-heading">{r.author}</span>}
                      {r.when && <span className="text-ink-soft"> · {r.when}</span>}
                    </figcaption>
                  </figure>
                ))}
              </div>
            )}
            {place && (
              <div className="mt-8 flex flex-wrap items-center justify-center gap-3 text-sm">
                {d.button !== false && <a className="btn-primary" href={place.reviewUrl} target="_blank" rel="noopener noreferrer">{R.googleButton}</a>}
                {place.mapsUri && <a className="btn-secondary" href={place.mapsUri} target="_blank" rel="noopener noreferrer">{R.googleAll}</a>}
                {reviews.length > 0 && <span className="w-full text-center text-xs text-ink-soft">{R.googleCredit}</span>}
              </div>
            )}
          </div>
        </section>
      );
    }

    case "faq": {
      const items = (d.items as { q: unknown; a: unknown }[]) ?? [];
      return (
        <section className="bg-surface">
          <div className="container-page max-w-3xl py-16">
            {t("title") && <h2 {...ed("title")} className="section-title mb-8 text-center">{t("title")}</h2>}
            <div className="divide-y divide-line ch-lg border border-line">
              {items.map((it, i) => (
                <details key={i} className="group p-5">
                  <summary className="flex cursor-pointer items-center justify-between font-display font-semibold text-heading">
                    <span {...ed(`items.${i}.q`)}>{tx(it.q, locale)}</span>
                    <Icon name="chevron-down" size={18} className="transition group-open:rotate-180" />
                  </summary>
                  <p {...ed(`items.${i}.a`)} className="mt-3 whitespace-pre-line text-ink-soft">{tx(it.a, locale)}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      );
    }

    case "cta": {
      const bg = (d.image as string) ?? "";
      const tel = settings.phone.replace(/[^\d+]/g, "");
      const showContact = !!d.showContact && !!(tel || settings.email);
      const body = (centered = false) => (
        <>
          {t("eyebrow") && <span {...ed("eyebrow")} className="text-xs font-extrabold uppercase tracking-[0.12em] text-accent">{t("eyebrow")}</span>}
          <h2 {...ed("title")} className="section-title mt-2 text-white">{t("title")}</h2>
          {t("subtitle") && <p {...ed("subtitle")} className={`mt-4 max-w-xl text-white/75 ${centered ? "mx-auto" : ""}`}>{t("subtitle")}</p>}
        </>
      );
      const action = (t("buttonLabel") || showContact) && (
        <div>
          {t("buttonLabel") && (
            <Link href={href(d.buttonHref as string, locale)} className="btn-primary">
              {t("buttonLabel")}
              <Icon name="arrow-right" size={16} />
            </Link>
          )}
          {showContact && (
            <div className="mt-6 grid gap-3 text-white/85">
              {tel && <a href={`tel:${tel}`} className="inline-flex items-center gap-2.5 hover:text-white">
                <Icon name="phone" size={16} className="text-accent" />
                {settings.phone}
              </a>}
              {settings.email && <a href={`mailto:${settings.email}`} className="inline-flex items-center gap-2.5 hover:text-white">
                <Icon name="mail" size={16} className="text-accent" />
                {settings.email}
              </a>}
            </div>
          )}
        </div>
      );
      return (
        <section className="relative isolate overflow-hidden bg-brand-dark text-white">
          {bg && (
            <div className="absolute inset-0 -z-10">
              <Img src={bg} alt="" className="object-cover opacity-35" />
            </div>
          )}
          {/* Soft fades so the dark band doesn't cut hard against light sections. */}
          <div className="fade-top-light" />
          <div className="fade-bottom-dark" />
          <AccentGrid />
          {action ? (
            <div className="container-page relative grid items-center gap-10 py-16 md:grid-cols-2 md:py-20">
              <div>{body(false)}</div>
              {action}
            </div>
          ) : (
            <div className="container-page relative py-16 text-center md:py-20">
              <div className="mx-auto max-w-3xl">{body(true)}</div>
            </div>
          )}
        </section>
      );
    }

    case "payment": {
      const amount = String(block.data.amount ?? "");
      const currency = String(block.data.currency ?? "usd").toUpperCase();
      return (
        <section className="bg-surface">
          <div className="container-page py-14 text-center md:py-16">
            {t("title") && <h2 {...ed("title")} className="section-title text-heading">{t("title")}</h2>}
            {t("subtitle") && <p {...ed("subtitle")} className="mx-auto mt-3 max-w-xl text-ink-soft">{t("subtitle")}</p>}
            <p className="mt-4 font-display text-3xl font-bold text-heading">{amount ? `${amount} ${currency}` : ""}</p>
            {pageId ? (
              <div className="flex justify-center"><PayButton pageId={pageId} blockId={block.id} locale={locale} label={t("buttonLabel") || "Buy now"} /></div>
            ) : (
              <p className="mt-4 text-sm text-ink-soft">Payment buttons work on published pages.</p>
            )}
          </div>
        </section>
      );
    }

    case "giftCard": {
      // 4.0: gift cards bought through Stripe; the code is shown back on this page and emailed.
      const { fixed, min, max } = giftAmounts(block.data);
      return (
        <section className="bg-cream" id={`gift-${block.id}`}>
          <div className="container-page py-14 text-center md:py-16">
            {t("title") && <h2 {...ed("title")} className="section-title text-heading">{t("title")}</h2>}
            {t("subtitle") && <p {...ed("subtitle")} className="mx-auto mt-3 max-w-xl text-ink-soft">{t("subtitle")}</p>}
            <GiftCardForm pageId={pageId} blockId={block.id} locale={locale} currency={String(block.data.currency ?? "usd")} fixed={fixed} custom={block.data.custom === true} min={min} max={max} showBalance={block.data.balance !== false} t={dict.gift} />
            {t("note") && <p {...ed("note")} className="mx-auto mt-6 max-w-xl whitespace-pre-line text-xs text-ink-soft">{t("note")}</p>}
          </div>
        </section>
      );
    }

    case "booking":
      return (
        <section className="bg-sand">
          <div className="container-page py-14 text-center md:py-16">
            {t("title") && <h2 {...ed("title")} className="section-title text-heading">{t("title")}</h2>}
            {t("subtitle") && <p {...ed("subtitle")} className="mx-auto mt-3 max-w-xl text-ink-soft">{t("subtitle")}</p>}
            <BookingWidget locale={locale} t={dict.booking} />
          </div>
        </section>
      );

    case "newsletter":
      return (
        <section className="bg-cream">
          <div className="container-page py-14 text-center md:py-16">
            {t("title") && <h2 {...ed("title")} className="section-title text-heading">{t("title")}</h2>}
            {t("subtitle") && <p {...ed("subtitle")} className="mx-auto mt-3 max-w-xl text-ink-soft">{t("subtitle")}</p>}
            <NewsletterSignup locale={locale} placeholder={t("placeholder")} buttonLabel={t("buttonLabel")} />
          </div>
        </section>
      );

    case "contactForm":
      return (
        <section className="bg-sand">
          <div className="container-page grid gap-10 py-16 lg:grid-cols-[1fr_1.15fr]">
            <div>
              {t("title") && <h2 {...ed("title")} className="section-title text-heading">{t("title")}</h2>}
              {t("subtitle") && <p {...ed("subtitle")} className="mt-4 text-ink-soft">{t("subtitle")}</p>}
              <ul className="mt-7 space-y-3.5 text-[15px]">
                {settings.phone && <li className="flex items-center gap-2.5"><Icon name="phone" size={17} className="shrink-0 text-accent-dark" /><a href={`tel:${settings.phone.replace(/[^\d+]/g, "")}`} className="hover:text-heading">{settings.phone}</a></li>}
                {settings.email && <li className="flex items-center gap-2.5"><Icon name="mail" size={17} className="shrink-0 text-accent-dark" /><a href={`mailto:${settings.email}`} className="hover:text-heading">{settings.email}</a></li>}
                {settings.address && <li className="flex items-center gap-2.5"><Icon name="map-pin" size={17} className="shrink-0 text-accent-dark" />{settings.address}</li>}
                {settings.hours && <li className="flex items-center gap-2.5"><Icon name="clock" size={17} className="shrink-0 text-accent-dark" />{settings.hours}</li>}
              </ul>
              {settings.serviceAreas.length > 0 && (
                <div className="mt-7 flex flex-wrap gap-2">
                  {settings.serviceAreas.map((a) => (
                    <span key={a} className="border border-line bg-surface px-3 py-1 text-xs font-semibold text-heading">{a}</span>
                  ))}
                </div>
              )}
            </div>
            <QuoteForm locale={locale} form={dict.contact.form} short={d.fields === "short"} />
          </div>
        </section>
      );

    case "video": {
      const src = (d.src as string) ?? "";
      if (!src) return null;
      const auto = !!d.autoplay;
      return (
        <section className="bg-surface">
          <div className="container-page max-w-4xl py-10">
            {t("title") && <h2 className="section-title mb-6 text-center">{t("title")}</h2>}
            <video
              src={src}
              poster={(d.poster as string) || undefined}
              controls
              playsInline
              muted={auto}
              autoPlay={auto}
              loop={!!d.loop}
              className="w-full ch-lg bg-brand-dark"
            />
            {t("caption") && <p className="mt-3 text-center text-sm text-ink-soft">{t("caption")}</p>}
          </div>
        </section>
      );
    }

    case "embed": {
      const embed = embedSrc((d.url as string) ?? "");
      if (!embed) return null;
      const ratio = embed.aspect === "video" ? "aspect-video" : embed.aspect === "tall" ? "aspect-[9/14] max-w-md" : "aspect-square max-w-xl";
      return (
        <section className="bg-surface">
          <VideoLd
            url={d.url as string}
            name={t("title") || t("caption") || `${settings.brandName} — project video`}
            description={t("caption")}
            uploadDate={pageDate}
          />
          <div className="container-page max-w-4xl py-10">
            {t("title") && <h2 className="section-title mb-6 text-center">{t("title")}</h2>}
            <div className={`mx-auto ${ratio} overflow-hidden ch-lg border border-line`}>
              <iframe
                src={embed.src}
                title={t("title") || "Embedded content"}
                allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                allowFullScreen
                loading="lazy"
                className="h-full w-full border-0"
              />
            </div>
            {t("caption") && <p className="mt-3 text-center text-sm text-ink-soft">{t("caption")}</p>}
          </div>
        </section>
      );
    }

    // ─── 3.8 blocks ───────────────────────────────────────────
    case "buttons": {
      const items = (d.items as { label: unknown; href?: string; variant?: string; newTab?: boolean }[]) ?? [];
      const justify = d.align === "center" ? "justify-center" : d.align === "end" ? "justify-end" : "justify-start";
      const size = d.size === "s" ? " ep-btn-s" : d.size === "l" ? " ep-btn-l" : "";
      const cls = (v?: string) => (v === "secondary" ? "btn-secondary" : v === "dark" ? "btn-dark" : v === "link" ? "ep-btn-link" : "btn-primary") + size;
      return (
        <section className="bg-surface">
          <div className={`container-page flex flex-wrap gap-3 py-6 ${justify}`}>
            {items.map((it, i) => {
              const to = href(String(it.href ?? ""), locale);
              const ext = /^https?:\/\//.test(to);
              const extra = it.newTab ? { target: "_blank", rel: "noopener noreferrer" } : {};
              const label = <span {...ed(`items.${i}.label`)}>{tx(it.label, locale)}</span>;
              return ext || it.newTab
                ? <a key={i} href={to} className={cls(it.variant)} {...extra}>{label}</a>
                : <Link key={i} href={to} className={cls(it.variant)}>{label}</Link>;
            })}
          </div>
        </section>
      );
    }

    case "pricing": {
      const plans = (d.plans as { name: unknown; price: unknown; period: unknown; description: unknown; features: unknown; buttonLabel: unknown; buttonHref?: string; highlight?: boolean }[]) ?? [];
      const cols = plans.length >= 4 ? "lg:grid-cols-4" : plans.length === 3 ? "lg:grid-cols-3" : "md:grid-cols-2";
      return (
        <section className="bg-cream">
          <div className="container-page py-16">
            {(t("title") || t("subtitle")) && (
              <div className="mx-auto mb-10 max-w-2xl text-center">
                {t("title") && <h2 {...ed("title")} className="section-title">{t("title")}</h2>}
                {t("subtitle") && <p {...ed("subtitle")} className="mt-4 text-ink-soft">{t("subtitle")}</p>}
              </div>
            )}
            <div className={`mx-auto grid max-w-6xl items-stretch gap-6 ${cols}`}>
              {plans.map((p, i) => {
                const features = tx(p.features, locale).split("\n").map((x) => x.trim()).filter(Boolean);
                return (
                  <div key={i} className={`card relative flex flex-col p-7 ${p.highlight ? "ring-2 ring-accent" : ""}`}>
                    {p.highlight && <span className="absolute -top-3 start-6 rounded-full bg-accent px-3 py-0.5 text-xs font-bold text-white">{dict.blocks.mostPopular}</span>}
                    <h3 {...ed(`plans.${i}.name`)} className="font-display text-lg font-bold text-heading">{tx(p.name, locale)}</h3>
                    <p className="mt-3 flex items-baseline gap-1.5">
                      <span {...ed(`plans.${i}.price`)} className="font-display text-4xl font-extrabold text-heading">{tx(p.price, locale)}</span>
                      {tx(p.period, locale) && <span className="text-sm text-ink-soft">/ <span {...ed(`plans.${i}.period`)}>{tx(p.period, locale)}</span></span>}
                    </p>
                    {tx(p.description, locale) && <p {...ed(`plans.${i}.description`)} className="mt-3 text-sm text-ink-soft">{tx(p.description, locale)}</p>}
                    {features.length > 0 && (
                      <ul className="mt-5 space-y-2.5 text-sm">
                        {features.map((f, j) => <li key={j} className="flex gap-2"><Icon name="check" size={18} className="mt-0.5 shrink-0 text-accent-dark" /><span>{f}</span></li>)}
                      </ul>
                    )}
                    {tx(p.buttonLabel, locale) && (
                      <div className="mt-auto pt-7">
                        <Link href={href(String(p.buttonHref ?? ""), locale)} className={`${p.highlight ? "btn-primary" : "btn-secondary"} w-full`}>{tx(p.buttonLabel, locale)}</Link>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      );
    }

    case "team": {
      const members = (d.members as { image?: string; name: unknown; role: unknown; bio: unknown; href?: string }[]) ?? [];
      return (
        <section className="bg-surface">
          <div className="container-page py-16">
            {(t("title") || t("subtitle")) && (
              <div className="mx-auto mb-10 max-w-2xl text-center">
                {t("title") && <h2 {...ed("title")} className="section-title">{t("title")}</h2>}
                {t("subtitle") && <p {...ed("subtitle")} className="mt-4 text-ink-soft">{t("subtitle")}</p>}
              </div>
            )}
            <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
              {members.map((m, i) => {
                const name = tx(m.name, locale);
                const inner = (
                  <>
                    <div className="relative aspect-square overflow-hidden ch-lg bg-brand-soft"><Img src={m.image ?? ""} alt={name} sizes="(min-width:1024px) 25vw, (min-width:640px) 50vw, 100vw" /></div>
                    <h3 {...ed(`members.${i}.name`)} className="mt-4 font-display font-bold text-heading">{name}</h3>
                    {tx(m.role, locale) && <p {...ed(`members.${i}.role`)} className="text-sm font-semibold text-accent-dark">{tx(m.role, locale)}</p>}
                    {tx(m.bio, locale) && <p {...ed(`members.${i}.bio`)} className="mt-2 text-sm leading-relaxed text-ink-soft">{tx(m.bio, locale)}</p>}
                  </>
                );
                return m.href && !edit ? <a key={i} href={href(m.href, locale)} className="block hover:opacity-90">{inner}</a> : <div key={i}>{inner}</div>;
              })}
            </div>
          </div>
        </section>
      );
    }

    case "logos": {
      const items = ((d.items as { image?: string; alt: unknown; href?: string }[]) ?? []).filter((x) => x.image);
      return (
        <section className="bg-surface">
          <div className="container-page py-12">
            {t("title") && <p {...ed("title")} className="mb-8 text-center text-xs font-extrabold uppercase tracking-[0.14em] text-ink-soft">{t("title")}</p>}
            <div className={`flex flex-wrap items-center justify-center gap-x-10 gap-y-6 ${d.grayscale ? "ep-logos-gray" : ""}`}>
              {items.map((l, i) => {
                const img = <span className="relative block h-12 w-32"><Img src={l.image!} alt={tx(l.alt, locale)} className="object-contain" sizes="128px" /></span>;
                return l.href ? <a key={i} href={href(l.href, locale)} target="_blank" rel="noopener noreferrer">{img}</a> : <span key={i}>{img}</span>;
              })}
              {edit && items.length === 0 && <p className="text-sm text-ink-soft">Add logos in the block settings.</p>}
            </div>
          </div>
        </section>
      );
    }

    case "tabs": {
      const items = (d.items as { label: unknown; content: unknown }[]) ?? [];
      return (
        <section className="bg-surface">
          <div className="container-page max-w-4xl py-14">
            {t("title") && <h2 {...ed("title")} className="section-title mb-8 text-center">{t("title")}</h2>}
            <Tabs edit={edit} items={items.map((it, i) => ({ label: tx(it.label, locale), html: safeHtml(tx(it.content, locale)), labelAttrs: ed(`items.${i}.label`), htmlAttrs: ed(`items.${i}.content`, true) }))} />
          </div>
        </section>
      );
    }

    case "iconList": {
      const items = (d.items as { icon?: string; title: unknown; text: unknown }[]) ?? [];
      const cols = d.columns === "1" ? "" : d.columns === "3" ? "sm:grid-cols-2 lg:grid-cols-3" : "sm:grid-cols-2";
      return (
        <section className="bg-surface">
          <div className="container-page max-w-5xl py-14">
            {t("title") && <h2 {...ed("title")} className="section-title mb-8 text-center">{t("title")}</h2>}
            <ul className={`grid gap-x-8 gap-y-5 ${cols}`}>
              {items.map((it, i) => (
                <li key={i} className="flex gap-3.5">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent-soft text-accent-dark"><Icon name={(it.icon as IconName) || "check"} size={18} /></span>
                  <div>
                    <p {...ed(`items.${i}.title`)} className="font-display font-semibold text-heading">{tx(it.title, locale)}</p>
                    {tx(it.text, locale) && <p {...ed(`items.${i}.text`)} className="mt-0.5 text-sm leading-relaxed text-ink-soft">{tx(it.text, locale)}</p>}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>
      );
    }

    case "social": {
      const links = ((d.links as { network?: string; href?: string }[]) ?? []).map((l) => ({ ...l, url: socialUrl(String(l.network ?? ""), String(l.href ?? "")) })).filter((l) => l.url);
      const justify = d.align === "start" ? "justify-start" : d.align === "end" ? "justify-end" : "justify-center";
      return (
        <section className="bg-surface">
          <div className="container-page py-8">
            {t("title") && <p {...ed("title")} className={`mb-4 font-display font-semibold text-heading ${d.align === "start" ? "" : d.align === "end" ? "text-end" : "text-center"}`}>{t("title")}</p>}
            <ul className={`flex flex-wrap gap-3 ${justify}`} aria-label={t("title") || dict.blocks.social}>
              {links.map((l, i) => (
                <li key={i}>
                  <a href={l.url!} target={l.url!.startsWith("http") ? "_blank" : undefined} rel="noopener noreferrer" aria-label={SOCIAL_LABEL[l.network ?? ""] ?? l.network}
                    className="grid h-11 w-11 place-items-center rounded-full border border-line text-heading transition hover:border-accent hover:text-accent-dark">
                    <Icon name={SOCIAL_ICON[l.network ?? ""] ?? "globe"} size={20} />
                  </a>
                </li>
              ))}
              {edit && links.length === 0 && <li className="text-sm text-ink-soft">Add links in the block settings.</li>}
            </ul>
          </div>
        </section>
      );
    }

    case "map": {
      const place = String(d.address || settings.address || "").trim().slice(0, 300);
      if (!place) return edit ? <section className="bg-surface"><p className="container-page py-10 text-center text-sm text-ink-soft">Type an address in the block settings.</p></section> : null;
      const zoom = ["12", "15", "17"].includes(String(d.zoom)) ? String(d.zoom) : "15";
      const h = d.height === "s" ? "h-64" : d.height === "l" ? "h-[34rem]" : "h-96";
      return (
        <section className="bg-surface">
          <div className="container-page py-10">
            {t("title") && <h2 {...ed("title")} className="section-title mb-6 text-center">{t("title")}</h2>}
            <div className={`${h} overflow-hidden ch-lg border border-line`}>
              <iframe src={`https://www.google.com/maps?q=${encodeURIComponent(place)}&z=${zoom}&output=embed`} title={t("title") || `${dict.blocks.mapTitle}: ${place}`}
                loading="lazy" referrerPolicy="no-referrer-when-downgrade" className={`h-full w-full border-0 ${edit ? "pointer-events-none" : ""}`} />
            </div>
          </div>
        </section>
      );
    }

    case "form":
      return (
        <section className="bg-sand">
          <div className="container-page max-w-2xl py-14">
            {t("title") && <h2 {...ed("title")} className="section-title text-center text-heading">{t("title")}</h2>}
            {t("subtitle") && <p {...ed("subtitle")} className="mx-auto mt-3 max-w-xl text-center text-ink-soft">{t("subtitle")}</p>}
            <div className="mt-8"><FormBlock slug={String(d.form ?? "")} dict={dict} edit={edit} /></div>
          </div>
        </section>
      );

    case "section": {
      const sid = safeBlockId(block.id);
      const css = scopeCss(String(d.css ?? ""), `[data-ep-sec="${sid}"]`, `k${sid}`);
      return (
        <section data-ep-sec={sid} className="ep-section">
          {css && <style dangerouslySetInnerHTML={{ __html: css }} />}
          <div dangerouslySetInnerHTML={{ __html: safeHtml(String(d.html ?? "").slice(0, 400_000), { svg: true, contained: true }) }} />
        </section>
      );
    }

    case "html":
      return (
        <section className="bg-surface">
          <div className="container-page py-8" dangerouslySetInnerHTML={{ __html: safeHtml((d.code as string) ?? "") }} />
        </section>
      );

    case "synced": {
      // 4.0: a section from the library, its blocks attached by PageView (withSections). Visitors get the blocks
      // as if they were the page's own; the canvas shows them as one unit (selected and edited as the section).
      const inner = Array.isArray(d.resolved) ? (d.resolved as Block[]) : [];
      const rendered = inner.length ? <BlockRenderer blocks={inner} locale={locale} dict={dict} settings={settings} first={priority} pageDate={pageDate} pageId={pageId} textEdit={edit} /> : null;
      if (!edit) return rendered;
      return (
        <div className="ep-synced" data-ep-synced={d.hasDraft ? "draft" : ""}>
          <span className="ep-synced-tag" data-ep-ui="" aria-hidden="true">
            <svg width="12" height="12" viewBox="0 0 20 20" fill="currentColor"><path d="M10 3a7 7 0 0 1 6.3 4H14a.75.75 0 0 0 0 1.5h4a.75.75 0 0 0 .75-.75v-4a.75.75 0 0 0-1.5 0v1.9A8.5 8.5 0 0 0 1.5 10a.75.75 0 0 0 1.5 0A7 7 0 0 1 10 3Zm8.5 7a.75.75 0 0 0-1.5 0 7 7 0 0 1-13.3 3H6a.75.75 0 0 0 0-1.5H2a.75.75 0 0 0-.75.75v4a.75.75 0 0 0 1.5 0v-1.9A8.5 8.5 0 0 0 18.5 10Z" /></svg>
            <span data-no-translate>{String(d.resolvedName || "")}</span>
            {!!d.hasDraft && <i data-ep-say="syncedDraft">unpublished changes</i>}
          </span>
          {d.missing ? <p className="container-page py-10 text-center text-sm text-ink-soft" data-ep-say="syncedMissing">This synced section was deleted from the library. Select it to remove it.</p> : rendered}
        </div>
      );
    }

    case "spacer": {
      const h = d.size === "sm" ? "h-6" : d.size === "lg" ? "h-24" : "h-14";
      return <div className={h} />;
    }

    default:
      return null;
  }
}
