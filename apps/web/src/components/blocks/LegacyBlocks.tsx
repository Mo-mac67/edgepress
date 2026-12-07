import Link from "next/link";
import { Icon } from "@/components/Icon";
import { ConsultForm } from "@/components/lux/ConsultForm";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries";
import { tx, type Block, type BlockType, type SiteSettings } from "@/lib/cms-types";
import { AccentGrid, Img, href } from "./BlockRenderer";

/**
 * 4.1.2: sections of sites built before EdgePress, kept with their original markup so those sites move over and
 * look the same. "feature" and "processFlow" come from the KingsPro construction site and use the normal theme.
 * The others are the "lux" design of the KingsPro cabinetry sites: their styles are public/lux.css, scoped to
 * .ep-lux, loaded only where one of them is on the page or the site's theme is Forest Lux.
 */
export const LUX_BLOCKS: ReadonlySet<BlockType> = new Set<BlockType>([
  "luxHero", "innerHero", "trustBand", "statement", "showcase", "splitBand", "materialBand", "leadBand",
  "projectRows", "processGrid", "materialStory", "pageEndCta", "b2bBand", "quotePage", "catalog", "exploreFeature",
]);
const LEGACY = new Set<BlockType>([...LUX_BLOCKS, "feature", "processFlow"]);
export const isLegacyBlock = (type: BlockType) => LEGACY.has(type);

export function LegacyBlock({ block, locale, settings }: { block: Block; locale: Locale; dict: Dictionary; settings: SiteSettings }) {
  const inner = <LegacyBody block={block} locale={locale} settings={settings} />;
  if (!LUX_BLOCKS.has(block.type)) return inner;
  return (
    <>
      {/* React puts this once into <head>, however many lux sections the page has. */}
      {/* eslint-disable-next-line @next/next/no-css-tags -- a static file loaded only for the lux design (public/lux.css) */}
      <link rel="stylesheet" href="/lux.css" precedence="lux" />
      <div className="ep-lux" style={{ display: "contents" }}>{inner}</div>
    </>
  );
}

function LegacyBody({ block, locale, settings }: { block: Block; locale: Locale; settings: SiteSettings }) {
  const d = block.data;
  const t = (k: string) => tx(d[k], locale);
  switch (block.type) {
    case "processFlow": {
      // Cinematic dark process: large shadowed photos with a slow hover
      // push-in, a brand-dark gradient, the step number set large into the
      // image and an accent "step" tag — dramatic and editorial.
      const items = (d.items as { number?: string; title: unknown; text: unknown; image?: string }[]) ?? [];
      const hasCta = !!(t("ctaLabel") && d.ctaHref);
      const stepWord = locale === "fr" ? "Étape" : "Step";
      return (
        <section className="relative isolate overflow-hidden bg-brand-dark text-white">
          <AccentGrid />
          <div className="container-page relative py-24 md:py-32">
            <div className="grid gap-8 md:grid-cols-[minmax(0,1fr)_minmax(300px,26rem)] md:items-end md:gap-14">
              <div>
                {t("eyebrow") && <span className="text-xs font-extrabold uppercase tracking-[0.16em] text-accent">{t("eyebrow")}</span>}
                <h2 className="section-title mt-3 text-white">{t("title")}</h2>
              </div>
              <div>
                {t("body") && <p className="leading-relaxed text-white/70">{t("body")}</p>}
                {hasCta && (
                  <Link href={href(d.ctaHref as string, locale)} className="btn-primary mt-6">
                    {t("ctaLabel")}
                    <Icon name="arrow-right" size={16} />
                  </Link>
                )}
              </div>
            </div>

            <div className="mt-16 grid gap-16 md:mt-24 md:gap-24">
              {items.map((it, i) => {
                const num = it.number ?? `0${i + 1}`;
                return (
                  <div key={i} className="group grid items-center gap-8 md:grid-cols-2 md:gap-16">
                    <div className={`relative aspect-[4/3] overflow-hidden ch-lg shadow-[0_28px_60px_-24px_rgba(0,0,0,0.7)] ${i % 2 ? "md:order-2" : ""}`}>
                      {it.image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={it.image}
                          alt={tx(it.title, locale)}
                          loading="lazy"
                          className="h-full w-full object-cover transition-transform duration-[1400ms] ease-out group-hover:scale-[1.07]"
                        />
                      ) : (
                        <div className="h-full w-full bg-white/5" />
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-brand-dark/80 via-brand-dark/10 to-transparent" />
                      <span className="absolute left-5 top-5 inline-flex items-center gap-2 rounded-full border border-white/25 bg-black/30 px-3 py-1 text-[0.7rem] font-semibold uppercase tracking-[0.18em] text-white backdrop-blur">
                        {stepWord} {num}
                      </span>
                      <span className="absolute bottom-4 left-6 font-display text-7xl font-light leading-none text-white/95 drop-shadow-[0_2px_22px_rgba(0,0,0,0.65)] md:text-8xl">
                        {num}
                      </span>
                    </div>
                    <div>
                      <div className="mb-5 h-px w-14 bg-accent" />
                      <h3 className="font-display text-3xl font-semibold tracking-[-0.01em] text-white md:text-[2.5rem]">{tx(it.title, locale)}</h3>
                      <p className="mt-4 max-w-xl leading-relaxed text-white/70">{tx(it.text, locale)}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      );
    }

    case "feature": {
      // Image-forward feature band: a real photo with a slow ken-burns drift
      // (overlay) or a hover push-in (split), brand-tinted. Attention-grabbing.
      const overlay = d.layout === "overlay";
      const bullets = (d.bullets as { text: unknown }[]) ?? [];
      const hasCta = !!(t("ctaLabel") && d.ctaHref);
      const cta = hasCta ? (
        <Link href={href(d.ctaHref as string, locale)} className="btn-primary mt-8">
          {t("ctaLabel")}
          <Icon name="arrow-right" size={16} />
        </Link>
      ) : null;

      if (overlay) {
        return (
          <section className="relative isolate overflow-hidden bg-brand-dark text-white">
            <div className="absolute inset-0 -z-10">
              <div className="kenburns h-full w-full">
                <Img src={d.image as string} alt={t("title")} className="object-cover" />
              </div>
              <div className="absolute inset-0 bg-gradient-to-r from-brand-dark via-brand-dark/75 to-brand-dark/20" />
              <div className="absolute inset-0 bg-gradient-to-t from-brand-dark/85 via-transparent to-transparent" />
            </div>
            <div className="container-page py-24 md:py-32">
              <div className="max-w-2xl">
                {t("eyebrow") && <span className="text-xs font-extrabold uppercase tracking-[0.14em] text-accent">{t("eyebrow")}</span>}
                <h2 className="section-title mt-3 text-white">{t("title")}</h2>
                {t("body") && <p className="mt-5 max-w-xl leading-relaxed text-white/80">{t("body")}</p>}
                {bullets.length > 0 && (
                  <ul className="mt-7 grid gap-3 sm:grid-cols-2">
                    {bullets.map((b, i) => (
                      <li key={i} className="flex items-start gap-2.5 text-sm text-white/90">
                        <Icon name="check" size={18} className="mt-0.5 shrink-0 text-accent" />
                        <span>{tx(b.text, locale)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {cta}
              </div>
            </div>
          </section>
        );
      }

      return (
        <section className="bg-white">
          <div className="container-page grid items-center gap-10 py-20 md:py-24 lg:grid-cols-2 lg:gap-16">
            <div className={`group relative aspect-[4/3] overflow-hidden ch-lg ${d.flip ? "lg:order-2" : ""}`}>
              <Img src={d.image as string} alt={t("title")} sizes="(max-width:1024px) 100vw, 50vw" className="object-cover transition-transform duration-[1400ms] ease-out group-hover:scale-[1.05]" />
              <div className="absolute inset-0 bg-gradient-to-t from-brand/25 to-transparent opacity-0 transition-opacity duration-500 group-hover:opacity-100" />
            </div>
            <div>
              {t("eyebrow") && <span className="eyebrow">{t("eyebrow")}</span>}
              <h2 className="section-title mt-3">{t("title")}</h2>
              {t("body") && <p className="mt-5 leading-relaxed text-ink-soft">{t("body")}</p>}
              {bullets.length > 0 && (
                <ul className="mt-6 grid gap-3 sm:grid-cols-2">
                  {bullets.map((b, i) => (
                    <li key={i} className="flex items-start gap-2.5 text-sm">
                      <Icon name="check" size={18} className="mt-0.5 shrink-0 text-accent-dark" />
                      <span className="text-ink">{tx(b.text, locale)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {cta}
            </div>
          </div>
        </section>
      );
    }

    case "luxHero": {
      return (
        <section className="lux-hero">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={(d.image as string) || undefined} alt={t("title")} />
          <div className="lux-hero-overlay" />
          <div className="lux-hero-copy">
            {t("eyebrow") && <p className="eyebrow light">{t("eyebrow")}</p>}
            <h1>{t("title")}</h1>
            {t("body") && <p>{t("body")}</p>}
            <div>
              {t("cta1Label") && <Link className="light-cta" href={href(d.cta1Href as string, locale)}>{t("cta1Label")}<Icon name="arrow-right" size={15} /></Link>}
              {t("cta2Label") && <Link className="ghost-cta" href={href(d.cta2Href as string, locale)}>{t("cta2Label")}<Icon name="chevron-down" size={15} /></Link>}
            </div>
          </div>
          {t("scrollLabel") && (
            <a className="hero-scroll" href="#kingspro-intro">{t("scrollLabel")}<Icon name="arrow-down" size={16} /></a>
          )}
        </section>
      );
    }

    case "innerHero": {
      const img = d.image as string;
      if (img)
        return (
          <section className="inner-hero-image">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={img} alt={t("title")} />
            <div className="inner-hero-copy on-image">
              {t("eyebrow") && <p className="eyebrow light">{t("eyebrow")}</p>}
              <h1>{t("title")}</h1>
              {t("body") && <p>{t("body")}</p>}
            </div>
          </section>
        );
      return (
        <section className="inner-page">
          <div className="inner-hero-copy">
            {t("eyebrow") && <p className="eyebrow">{t("eyebrow")}</p>}
            <h1>{t("title")}</h1>
            {t("body") && <p>{t("body")}</p>}
          </div>
        </section>
      );
    }

    case "trustBand": {
      const items = (d.items as { text: unknown }[]) ?? [];
      return (
        <section className="trust-band">
          {items.map((it, i) => (
            <div key={i}>
              <span>0{i + 1}</span>
              <p>{tx(it.text, locale)}</p>
            </div>
          ))}
        </section>
      );
    }

    case "statement": {
      return (
        <section className="editorial-statement" id="kingspro-intro">
          {t("eyebrow") && <p className="eyebrow">{t("eyebrow")}</p>}
          <h2>{t("title")}</h2>
          {t("body") && <p>{t("body")}</p>}
        </section>
      );
    }

    case "showcase": {
      const items = (d.items as { image: string; name: unknown; meta: unknown; href?: string }[]) ?? [];
      return (
        <section className="selected-projects">
          <div className="section-title-row">
            <div>
              {t("eyebrow") && <p className="eyebrow">{t("eyebrow")}</p>}
              <h2>{t("title")}</h2>
            </div>
            <div>
              {t("body") && <p>{t("body")}</p>}
              {t("linkLabel") && <Link className="arrow-link" href={href(d.linkHref as string, locale)}>{t("linkLabel")}<Icon name="arrow-right" size={15} /></Link>}
            </div>
          </div>
          <div className="project-triptych">
            {items.map((it, i) => (
              <Link key={i} href={href(it.href || (d.linkHref as string), locale)}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={it.image} alt={tx(it.name, locale)} loading="lazy" />
                <span><b>{tx(it.name, locale)}</b><small>{tx(it.meta, locale)}</small></span>
              </Link>
            ))}
          </div>
        </section>
      );
    }

    case "splitBand": {
      const overlay = d.layout === "overlay";
      const cta = t("ctaLabel") && (
        <Link className={`line-cta ${overlay ? "light" : "light"}`} href={href(d.ctaHref as string, locale)}>{t("ctaLabel")}<Icon name="arrow-right" size={15} /></Link>
      );
      if (overlay)
        return (
          <section className="studio-home-band">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={(d.image as string) || undefined} alt={t("title")} loading="lazy" />
            <div>
              {t("eyebrow") && <p className="eyebrow light">{t("eyebrow")}</p>}
              <h2>{t("title")}</h2>
              {t("body") && <p>{t("body")}</p>}
              {t("ctaLabel") && <Link className="light-cta" href={href(d.ctaHref as string, locale)}>{t("ctaLabel")}<Icon name="arrow-right" size={15} /></Link>}
            </div>
          </section>
        );
      return (
        <section className="craft-band" style={d.flip ? { gridTemplateColumns: ".88fr 1.12fr" } : undefined}>
          <div className="craft-image" style={d.flip ? { order: 2 } : undefined}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={(d.image as string) || undefined} alt={t("title")} loading="lazy" />
          </div>
          <div className="craft-copy">
            {t("eyebrow") && <p className="eyebrow light">{t("eyebrow")}</p>}
            <h2>{t("title")}</h2>
            {t("body") && <p>{t("body")}</p>}
            {cta}
          </div>
        </section>
      );
    }

    case "materialBand": {
      const raw = t("title");
      const m = raw.match(/^([0-9,\s]+)(.*?)([0-9]+)(.*)$/);
      const headline = m ? (
        <><span className="numeric-font">{m[1].trim()}</span>{" "}{m[2]}<span className="numeric-font">{m[3]}</span>{m[4]}</>
      ) : raw;
      return (
        <section className="material-home-band">
          <div>
            {t("eyebrow") && <p className="eyebrow">{t("eyebrow")}</p>}
            <h2>{headline}</h2>
          </div>
          <div>
            {t("body") && <p>{t("body")}</p>}
            {t("ctaLabel") && <Link className="line-cta" href={href(d.ctaHref as string, locale)}>{t("ctaLabel")}<Icon name="arrow-right" size={15} /></Link>}
          </div>
          {d.image ? (
            <div className="material-feature-image">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={d.image as string} alt="" loading="lazy" />
            </div>
          ) : null}
        </section>
      );
    }

    case "leadBand": {
      return (
        <section className="lead-band">
          <div>
            {t("eyebrow") && <p className="eyebrow">{t("eyebrow")}</p>}
            <h2>{t("title")}</h2>
          </div>
          <div>
            {t("body") && <p>{t("body")}</p>}
            {t("ctaLabel") && <Link className="ink-cta" href={href(d.ctaHref as string, locale)}>{t("ctaLabel")}<Icon name="arrow-right" size={15} /></Link>}
          </div>
        </section>
      );
    }

    case "projectRows": {
      // v2 projects page: full-bleed alternating image/caption rows. Number and
      // reverse are derived from position so admins only edit image/name/meta.
      const items = (d.items as { image: string; name: unknown; meta: unknown; href?: string }[]) ?? [];
      return (
        <section className="inner-page projects-page-new">
          {(t("eyebrow") || t("title") || t("body")) && (
            <div className="inner-hero-copy">
              {t("eyebrow") && <p className="eyebrow">{t("eyebrow")}</p>}
              <h1>{t("title")}</h1>
              {t("body") && <p>{t("body")}</p>}
            </div>
          )}
          {items.map((it, i) => (
            <article className={`project-row ${i % 2 ? "reverse" : ""}`} key={i}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={it.image} alt={tx(it.name, locale)} loading={i === 0 ? undefined : "lazy"} />
              <div><span>0{i + 1}</span><h2>{tx(it.name, locale)}</h2><p>{tx(it.meta, locale)}</p></div>
            </article>
          ))}
        </section>
      );
    }

    case "processGrid": {
      // v2 craft page: dark hero image then a 5-step editorial column.
      const items = (d.items as { image?: string; number?: string; title: unknown; body: unknown }[]) ?? [];
      return (
        <section className="inner-page craft-page-new">
          {(d.heroImage || t("title")) && (
            <div className="inner-hero-image">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {d.heroImage ? <img src={d.heroImage as string} alt={t("title")} /> : null}
              <div className="inner-hero-copy on-image">
                {t("eyebrow") && <p className="eyebrow light">{t("eyebrow")}</p>}
                <h1>{t("title")}</h1>
                {t("body") && <p>{t("body")}</p>}
              </div>
            </div>
          )}
          <div className="process-editorial">
            {items.map((it, i) => (
              <article key={i}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {it.image ? <img src={it.image} alt="" loading="lazy" /> : <span aria-hidden />}
                <div className="process-copy">
                  <span>{it.number ?? `0${i + 1}`}</span>
                  <h2>{tx(it.title, locale)}</h2>
                  <p>{tx(it.body, locale)}</p>
                </div>
              </article>
            ))}
          </div>
        </section>
      );
    }

    case "materialStory": {
      // v2 materials page: paired story blocks. `wood` variant flips the image
      // to the left (matching v2's .wood-story rule).
      const wood = d.variant === "wood";
      const copy = (
        <div>
          <span className="story-number">{(d.number as string) ?? "01"}</span>
          <h2>{t("title")}</h2>
          {t("body") && <p>{t("body")}</p>}
          {t("ctaLabel") && <Link className="line-cta" href={href(d.ctaHref as string, locale)}>{t("ctaLabel")}<Icon name="arrow-right" size={15} /></Link>}
        </div>
      );
      const study = (
        <div className="material-case-study">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={(d.image as string) || undefined} alt={t("caption")} loading="lazy" />
          <div><span>{t("captionLabel") || (locale === "fr" ? "Réalisation" : "Real finished work")}</span><b>{t("caption")}</b></div>
        </div>
      );
      return (
        <article className={`material-story ${wood ? "wood-story" : "paint-story"}`}>
          {wood ? <>{study}{copy}</> : <>{copy}{study}</>}
        </article>
      );
    }

    case "pageEndCta": {
      return (
        <div className="page-end-cta">
          <h2>{t("title")}</h2>
          {t("ctaLabel") && <Link className="ink-cta" href={href(d.ctaHref as string, locale)}>{t("ctaLabel")}<Icon name="arrow-right" size={15} /></Link>}
        </div>
      );
    }

    case "b2bBand": {
      const items = (d.items as { image?: string; title: unknown; text: unknown }[]) ?? [];
      return (
        <section className="b2b-band">
          {t("eyebrow") && <p className="eyebrow">{t("eyebrow")}</p>}
          <h2>{t("title")}</h2>
          <div className="b2b-grid">
            {items.map((it, i) => (
              <article key={i}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {it.image ? <img src={it.image} alt="" loading="lazy" /> : null}
                <h3>{tx(it.title, locale)}</h3>
                <p>{tx(it.text, locale)}</p>
              </article>
            ))}
          </div>
          {t("ctaLabel") && <Link className="light-cta" href={href(d.ctaHref as string, locale)}>{t("ctaLabel")}<Icon name="arrow-right" size={15} /></Link>}
        </section>
      );
    }

    case "quotePage": {
      const tel = settings.phone.replace(/[^\d+]/g, "");
      return (
        <section className="quote-page-new">
          <div className="quote-side">
            {t("eyebrow") && <p className="eyebrow light">{t("eyebrow")}</p>}
            <h1>{t("title")}</h1>
            {t("body") && <p>{t("body")}</p>}
            <div className="contact-lines">
              <a href={`tel:${tel}`}><Icon name="phone" size={16} />{settings.phone}</a>
              <a href={`mailto:${settings.email}`}><Icon name="mail" size={16} />{settings.email}</a>
              <span><Icon name="map-pin" size={16} />{settings.address}</span>
            </div>
          </div>
          <ConsultForm locale={locale} phone={settings.phone} />
        </section>
      );
    }

    case "catalog": {
      const items = ((d.items as { image?: string; name?: unknown; code?: string; tag?: unknown; hidden?: boolean }[]) ?? [])
        .filter((it) => !it.hidden && it.image);
      const hasHead = !!(t("title") || t("subtitle"));
      if (items.length === 0 && !hasHead) return null;
      return (
        <section className="bg-cream">
          <div className={`container-page ${hasHead ? "py-14" : "pt-8 pb-14"}`}>
            {hasHead && (
              <div className="mb-9 max-w-2xl">
                {t("title") && <h2 className="section-title">{t("title")}</h2>}
                {t("subtitle") && <p className="mt-3 text-ink-soft">{t("subtitle")}</p>}
              </div>
            )}
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {items.map((it, i) => (
                <figure key={i} className="group flex flex-col overflow-hidden rounded-lg border border-line bg-white transition hover:-translate-y-1 hover:shadow-lg">
                  <div className="relative aspect-[3/4] bg-sand p-4">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={it.image} alt={tx(it.name, locale)} loading="lazy" className="h-full w-full object-contain transition duration-500 group-hover:scale-[1.04]" />
                  </div>
                  <figcaption className="border-t border-line px-3.5 py-3">
                    <p className="font-display text-lg font-semibold leading-tight text-brand">{tx(it.name, locale)}</p>
                    <p className="mt-0.5 flex items-center gap-2 text-[0.7rem] text-ink-soft">
                      {it.code && <span className="font-mono tracking-tight text-accent-dark">{it.code}</span>}
                      {tx(it.tag, locale) && <span className="truncate">{tx(it.tag, locale)}</span>}
                    </p>
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        </section>
      );
    }

    case "exploreFeature":
      return (
        <section className="home-explore-feature">
          <div>
            {t("eyebrow") && <p>{t("eyebrow")}</p>}
            <h2>{t("title")}</h2>
            {t("body") && <span>{t("body")}</span>}
            {t("ctaLabel") && <Link href={href(d.ctaHref as string, locale)}>{t("ctaLabel")}</Link>}
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element -- as on the original site */}
          {d.image ? <img src={d.image as string} alt={t("imageAlt")} /> : null}
        </section>
      );

    default:
      return null;
  }
}
