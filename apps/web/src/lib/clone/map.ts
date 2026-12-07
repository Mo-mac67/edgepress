/**
 * Section → EdgePress blocks, by rules (3.8 site clone). Each captured section is matched against the shapes
 * EdgePress has (hero, cards, stats, pricing, team, quotes, logos, FAQ, gallery, picture + text, call to action,
 * form, video, map, text). A clear match becomes native, editable blocks with the text copied exactly; anything
 * unclear becomes an exact section (its own HTML and CSS, scoped), so nothing is lost or invented.
 */
import type { CaptureItem, CaptureSection, CloneMode } from "./types";
import { richFromSection } from "./html";

export type Loc = { en: string; fr: string; [locale: string]: string };
export type DraftBlock = { type: string; data: Record<string, unknown>; style?: Record<string, unknown> };
export type FormRequest = { key: string; title: string; fields: { key: string; label: string; type: string; required?: boolean; placeholder?: string; options?: string[] }[]; submitLabel: string };
export type Mapped = { blocks: DraftBlock[]; kind: string; confidence: number; exact: boolean; notes: string[]; forms: FormRequest[] };

const NUMBER_FIRST = /^\s*[+\-~≈]?[\d۰-۹٠-٩][\d۰-۹٠-٩.,\s]*(%|\+|k|m|x|×|★)?(?=\s|$)/i;
const QUOTE = /^["“”«»„']|["“”«»„']$/;
const PERSONISH = /^[\p{Lu}\p{Lo}][\p{L}.'-]+(\s+[\p{Lu}\p{Lo}][\p{L}.'-]+){0,3}$/u;
const TEAM_WORDS = /\b(team|staff|people|our (doctors|experts|lawyers|agents)|meet|leadership|founders)\b|تیم|کارکنان|همکاران|پزشکان/i;
const QUOTE_WORDS = /testimonial|review|what (our )?(clients|customers|people|patients) say|kind words|نظرات|رضایت|گفته‌اند/i;
const STEP_WORDS = /^(step\s*\d|\d+[.)]\s|0?\d$|گام|مرحله)/i;

export function makeLoc(locale: string) {
  return (v: string | undefined): Loc => ({ en: "", fr: "", [locale]: String(v ?? "").slice(0, 4000) }) as Loc;
}

const big = (s: CaptureSection) => s.images.filter((i) => i.w >= 240 && i.h >= 160).sort((a, b) => b.w * b.h - a.w * a.h);
const firstHeading = (s: CaptureSection, max = 6) => s.headings.find((h) => h.level <= max)?.text ?? "";
const short = (t: string, n: number) => t.length <= n;
/** Texts that are not also heading or item text (the section's own lead paragraph). */
function leadTexts(s: CaptureSection): string[] {
  const inItems = new Set(s.items.flatMap((i) => [i.title, ...i.text.split("\n"), ...i.list]));
  const inHeads = new Set(s.headings.map((h) => h.text));
  return s.texts.filter((t) => !inItems.has(t) && !inHeads.has(t) && !s.faq.some((f) => f.a === t || f.q === t));
}
function stepNumber(t: string, i: number) { return (/^\s*(\d{1,2})/.exec(t)?.[1] ?? String(i + 1)).padStart(2, "0"); }
function itemsWith(items: CaptureItem[], test: (i: CaptureItem) => boolean, share = 0.75) { return items.length >= 2 && items.filter(test).length >= Math.ceil(items.length * share); }

/** Picks the native shape for one section. `first`: the first section of the page. */
export function mapSection(s: CaptureSection, ctx: { locale: string; first: boolean; mode: CloneMode; formKey: string; pageBg?: string }): Mapped {
  const L = makeLoc(ctx.locale);
  const notes: string[] = [];
  const title = firstHeading(s, 3), lead = leadTexts(s);
  const buttons = s.buttons.filter((b) => b.label && b.label.length <= 40);
  const exact = (kind: string, why?: string): Mapped => {
    if (why) notes.push(why);
    return { blocks: [{ type: "section", data: { html: s.html, css: s.css } }], kind, confidence: 0, exact: true, notes, forms: [] };
  };
  if (ctx.mode === "exact") return exact("exact");

  // Forms: sign-in and payment forms are never rebuilt; others become an EdgePress form.
  if (s.form) {
    if (s.form.sensitive || !s.form.fields.length) return exact("form", "A sign-in or payment form is shown as it looked, without working fields (EdgePress never recreates those).");
    const fields: FormRequest["fields"] = [];
    const radios = new Map<string, FormRequest["fields"][number]>();
    for (const f of s.form.fields) {
      if (f.type === "radio") { const g = radios.get(f.name); if (g) { g.options = [...(g.options ?? []), ...(f.options ?? [])]; continue; } }
      const key = (f.name || f.label).toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || `field_${fields.length + 1}`;
      const type = f.type === "radio" ? "select" : ["email", "tel", "textarea", "number", "select", "checkbox", "file"].includes(f.type) ? f.type : "text";
      const field = { key: fields.some((x) => x.key === key) ? `${key}_${fields.length + 1}` : key, label: f.label || key, type, ...(f.required ? { required: true } : {}), ...(f.placeholder ? { placeholder: f.placeholder } : {}), ...(f.options?.length ? { options: f.options } : {}) };
      if (f.type === "radio") radios.set(f.name, field);
      fields.push(field);
    }
    const form: FormRequest = { key: ctx.formKey, title: title || "Form", fields: fields.slice(0, 30), submitLabel: s.form.submit || "Send" };
    const formBlock: DraftBlock = { type: "form", data: { title: L(title), subtitle: L(lead.filter((t) => !fields.some((f) => f.label === t)).slice(0, 2).join(" ")), form: `__EP_FORM_${ctx.formKey}__` } };
    return { blocks: [formBlock], kind: "form", confidence: 0.9, exact: false, notes, forms: [form] };
  }

  // FAQ
  if (s.faq.length >= 2) return native("faq", 0.95, [{ type: "faq", data: { title: L(title), items: s.faq.map((f) => ({ q: L(f.q), a: L(f.a) })) } }]);

  // Hero: the first section, a large heading, a picture behind it or a tall band.
  const hero = big(s)[0];
  if (ctx.first && title && (s.bgImage || s.box.h >= 380 || (hero && s.columns?.length === 2)) && s.items.length < 3 && s.textLength < 900) {
    const sub = lead[0] ?? "";
    const image = s.bgImage || hero?.src || "";
    const blocks: DraftBlock[] = [{ type: "hero", data: {
      image, video: "", stars: false, eyebrow: L(""), title: L(title), subtitle: L(sub),
      primaryLabel: L(buttons[0]?.label), primaryHref: buttons[0]?.href ?? "", secondaryLabel: L(buttons[1]?.label), secondaryHref: buttons[1]?.href ?? "",
    } }];
    if (!image) notes.push("The top section has no picture: the hero shows the theme colour.");
    return native("hero", image ? 0.9 : 0.7, blocks);
  }

  const items = s.items;
  // Stats: numbers with labels.
  if (itemsWith(items, (i) => NUMBER_FIRST.test(i.all) && short(i.all, 60)) && items.length <= 6) {
    return native("stats", 0.9, [
      ...(title ? [{ type: "header", data: { eyebrow: L(""), title: L(title), subtitle: L(lead[0]), align: "center" } }] : []),
      { type: "stats", data: { raised: false, items: items.map((i) => { const value = NUMBER_FIRST.exec(i.all)?.[0].trim() ?? ""; return { value, label: L(i.all.slice(value.length).trim() || i.title) }; }) } },
    ]);
  }
  // Pricing: plans with prices.
  if (itemsWith(items, (i) => !!i.price, 0.6) && items.length <= 6) {
    const max = Math.max(...items.map((i) => i.box.h));
    return native("pricing", 0.85, [{ type: "pricing", data: { title: L(title), subtitle: L(lead[0]), plans: items.map((i) => ({
      name: L(i.title), price: L(i.price), period: L(/\/\s*(month|mo|year|yr|ماه|سال)\b/i.exec(i.all)?.[1] ?? ""), description: L(i.text.split("\n").find((t) => !i.list.includes(t) && !t.includes(i.price)) ?? ""),
      features: L(i.list.join("\n")), buttonLabel: L(i.button?.label), buttonHref: i.button?.href ?? "", highlight: items.length > 2 && i.box.h === max && items.filter((x) => x.box.h === max).length === 1,
    })) } }]);
  }
  // Quotes.
  if (itemsWith(items, (i) => !!i.quote || QUOTE.test(i.text.trim()), 0.6) || (QUOTE_WORDS.test(title) && items.length >= 2)) {
    return native("testimonials", 0.85, [{ type: "testimonials", data: { title: L(title), subtitle: L(lead[0]), showSchema: false, items: items.map((i) => {
      const quote = (i.quote || i.text.split("\n")[0] || i.all).replace(/^["“”«»„']+|["“”«»„']+$/g, "").trim();
      const rest = i.all.replace(quote, "").replace(/["“”«»„']/g, "").trim().split(/\s{2,}|\n|·|—|-\s/).map((x) => x.trim()).filter(Boolean);
      return { quote: L(quote), author: i.title && !quote.includes(i.title) ? i.title : rest[0] ?? "", role: L(rest[1] ?? ""), rating: "5" };
    }) } }]);
  }
  // Team: people with photos.
  if (itemsWith(items, (i) => !!i.img && !!i.title && PERSONISH.test(i.title) && short(i.title, 40) && !i.price) && (TEAM_WORDS.test(title) || items.every((i) => (i.img?.h ?? 0) >= (i.img?.w ?? 1) * 0.8))) {
    return native("team", 0.8, [{ type: "team", data: { title: L(title), subtitle: L(lead[0]), members: items.map((i) => ({ image: i.img?.src ?? "", name: L(i.title), role: L(i.text.split("\n")[0] ?? ""), bio: L(i.text.split("\n").slice(1).join(" ")), href: i.href })) } }]);
  }
  // Logos: many small pictures, almost no text.
  if ((items.length >= 3 && items.every((i) => i.img && short(i.all, 24))) || (s.images.length >= 4 && s.textLength - title.length < 40 && s.images.every((i) => i.h <= 140))) {
    const logos = items.length >= 3 ? items.map((i) => ({ image: i.img!.src, alt: L(i.img!.alt || i.title), href: i.href })) : s.images.map((i) => ({ image: i.src, alt: L(i.alt), href: "" }));
    return native("logos", 0.85, [{ type: "logos", data: { title: L(title), items: logos, grayscale: false } }]);
  }
  // Steps: numbered items.
  if (itemsWith(items, (i) => STEP_WORDS.test(i.title) || STEP_WORDS.test(i.all))) {
    return native("steps", 0.8, [{ type: "steps", data: { title: L(title), subtitle: L(lead[0]), items: items.map((i, n) => ({ step: stepNumber(i.title || i.all, n), title: L(i.title.replace(/^\s*(step\s*)?\d+[.):]?\s*/i, "")), text: L(i.text) })) } }]);
  }
  // Cards with pictures → gallery with captions; without → cards.
  if (itemsWith(items, (i) => !!i.title && (!!i.text || !!i.img)) && items.length <= 12) {
    if (itemsWith(items, (i) => !!i.img, 0.6)) {
      return native("gallery", 0.75, [{ type: "gallery", data: { title: L(title), subtitle: L(lead[0]), items: items.map((i) => ({ image: i.img?.src ?? "", title: L(i.title), caption: L(i.text.split("\n")[0] ?? ""), href: i.href })) } }]);
    }
    return native("cards", 0.8, [{ type: "cards", data: { title: L(title), subtitle: L(lead[0]), items: items.map((i) => ({ icon: "check", title: L(i.title), text: L(i.text) })) } }]);
  }
  // Pictures only.
  if (s.images.length >= 3 && s.textLength - title.length < 200) {
    return native("gallery", 0.8, [{ type: "gallery", data: { title: L(title), subtitle: L(""), items: s.images.map((i) => ({ image: i.src, title: L(""), caption: L(i.alt), href: "" })) } }]);
  }
  // Video and maps.
  const video = s.frames.find((f) => /youtube\.com|youtu\.be|vimeo\.com/.test(f.src));
  const map = s.frames.find((f) => /google\.[a-z.]+\/maps|maps\.google/.test(f.src));
  if ((video || map) && s.textLength < 600) {
    const out: DraftBlock[] = [];
    if (title || lead.length) out.push({ type: "header", data: { eyebrow: L(""), title: L(title), subtitle: L(lead.join(" ")), align: "center" } });
    if (video) out.push({ type: "embed", data: { url: video.src.replace(/\/embed\/([\w-]+).*/, "/watch?v=$1"), title: L(""), caption: L("") } });
    if (map) {
      let place = "";
      try { const u = new URL(map.src); place = u.searchParams.get("q") ?? u.searchParams.get("query") ?? ""; } catch { /* keep empty */ }
      out.push({ type: "map", data: { title: L(""), address: place, zoom: "15", height: "m" } });
      if (!place) notes.push("The map's place could not be read: type the address in the Map block.");
    }
    return native(video ? "video" : "map", 0.8, out);
  }
  const ownVideo = s.frames.find((f) => f.tag === "video");
  if (ownVideo && s.textLength < 600) return native("video", 0.75, [{ type: "video", data: { src: ownVideo.src, poster: ownVideo.poster, title: L(title), caption: L(lead[0]), autoplay: false, loop: false } }]);

  // One picture beside text.
  const pics = big(s);
  if (pics.length === 1 && (s.columns?.length ?? 0) === 2 && title && s.items.length < 2) {
    const picLeft = pics[0] && s.columns && (s.images[0]?.w ?? 0) > 0 && s.html.indexOf(pics[0].src) < s.html.indexOf(title.slice(0, 20));
    return native("imageText", 0.8, [{ type: "imageText", data: {
      image: pics[0].src, flip: !picLeft, eyebrow: L(""), title: L(title), body: L(lead.filter((t) => t.length > 40 || lead.length < 3).join("\n\n")),
      bullets: lead.filter((t) => t.length <= 40 && lead.length >= 3).map((t) => ({ text: L(t) })), linkLabel: L(buttons[0]?.label), linkHref: buttons[0]?.href ?? "",
    } }]);
  }
  // A short band with a button: call to action.
  if (title && buttons.length >= 1 && buttons.length <= 2 && s.textLength < 360 && s.images.length <= 1 && !s.items.length) {
    return native("cta", s.dark ? 0.85 : 0.7, [{ type: "cta", data: { eyebrow: L(""), title: L(title), subtitle: L(lead.join(" ")), buttonLabel: L(buttons[0].label), buttonHref: buttons[0].href, image: s.bgImage || "", showContact: false } }]);
  }
  // Page heading band: a title and a line or two.
  if (title && s.headings.length <= 2 && lead.length <= 2 && !s.images.length && !buttons.length && s.textLength < 400) {
    return native("header", 0.85, [{ type: "header", data: { eyebrow: L(""), title: L(title), subtitle: L(lead.join(" ")), align: s.align === "center" ? "center" : "left" } }]);
  }
  // Text (with a few pictures) in one column.
  if ((!s.columns || s.columns.length < 2) && s.items.length < 2 && s.textLength > 0) {
    const html = richFromSection(s.html);
    if (html) return native("text", s.images.length <= 2 ? 0.75 : 0.55, [{ type: "richtext", data: { html: L(html) } }]);
  }
  // Several columns of mixed content: kept exact in smart mode, as text in editable mode.
  if (ctx.mode === "editable") {
    const html = richFromSection(s.html);
    notes.push("This section had a layout EdgePress blocks do not have: its content is kept as text.");
    return native("text", 0.4, [{ type: "richtext", data: { html: L(html) } }]);
  }
  return exact("layout", "Kept exactly as it looked (its own layout). Its text is still editable in the section's HTML.");

  function native(kind: string, confidence: number, blocks: DraftBlock[]): Mapped {
    // Smart mode keeps doubtful matches exact; editable mode always uses blocks.
    if (ctx.mode === "smart" && confidence < 0.5) return exact(kind, "Kept exactly as it looked: no EdgePress block fits it closely.");
    return { blocks: blocks.map((b) => withStyle(b, s, ctx.pageBg)), kind, confidence, exact: false, notes, forms: [] };
  }
}

/** The section's background as a block style (colour, or the picture behind a band). */
function withStyle(b: DraftBlock, s: CaptureSection, pageBg?: string): DraftBlock {
  if (["hero", "cta", "section"].includes(b.type)) return b;
  const style: Record<string, unknown> = {};
  if (s.bg && s.bg.toLowerCase() !== (pageBg ?? "#ffffff").toLowerCase() && /^#[0-9a-f]{6}$/i.test(s.bg)) { style.background = "custom"; style.customBg = s.bg; }
  if (s.bgImage) { style.bgImage = s.bgImage; style.overlay = s.dark ? "dark" : "none"; if (s.dark) style.overlayOpacity = 50; }
  if (s.align === "center" && b.type === "richtext") style.align = "center";
  return Object.keys(style).length ? { ...b, style } : b;
}
