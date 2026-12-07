/**
 * CMS content model — shared between server (store/render) and client (editor).
 * NO "server-only" import here so the block editor can use the schema too.
 */
import { defaultLocale, type Locale } from "./i18n";
import type { BlockStyle } from "./block-style";

/** Localized text. en/fr are always present (built-ins); any additional
 *  configured locale may be added as an extra key. */
export type Localized = { en: string; fr: string; [locale: string]: string };

export interface Block {
  id: string;
  type: BlockType;
  /** Field values keyed by field key. Localized fields hold {en,fr}; lists hold arrays. A "columns" block holds
   *  its inner blocks in data.columns[].blocks (see block-tree.ts). */
  data: Record<string, unknown>;
  /** 3.7: design settings of this block (see block-style.ts). */
  style?: BlockStyle;
}

export interface Page {
  id: string;
  slug: string; // "" = home
  status: "published" | "draft";
  title: Localized;
  /** SEO description. */
  description: Localized;
  blocks: Block[];
  /** "blocks" (default) renders the block list; "html" renders rawHtml as-is. */
  mode?: "blocks" | "html";
  /** Full HTML document or fragment for mode:"html" (drag-and-drop imports).
   *  Used for every locale unless overridden in rawHtmlI18n. */
  rawHtml?: string;
  /** Optional per-locale HTML for mode:"html". A locale present here overrides
   *  rawHtml for that language; locales without an entry fall back to rawHtml.
   *  Lets a Custom-HTML page be genuinely different per language. */
  rawHtmlI18n?: Record<string, string>;
  /** For mode:"html": hide the site header/footer so the page is standalone. */
  hideChrome?: boolean;
  /** 3.8, mode:"html": the page's forms may send (to EdgePress forms). */
  htmlForms?: boolean;
  /** 3.8, mode:"html": the page's own scripts run, isolated from the site (no access to its cookies or pages). */
  htmlScripts?: boolean;
  /** System pages (home, contact) can't be deleted but are fully editable. */
  system?: boolean;
  /** Per-locale signature of the SOURCE content at translation time — used to
   *  flag a translation as outdated when the source changes since. */
  i18n?: Record<string, string>;
  /** A/B headline test: candidate hero headlines. When 2+ are set, each visit
   *  gets a random one and impressions/conversions are tracked per variant. */
  ab?: { headlines: string[] };
  /** Scheduled publishing: a draft goes live automatically once this ISO time
   *  passes (evaluated at read time — no cron needed on the edge). */
  publishAt?: string;
  /** Soft delete: hidden everywhere, restorable from the Trash view. */
  trashed?: boolean;
  trashedAt?: string;
  /** Per-page SEO overrides (managed in the editor + SEO tab). */
  seo?: {
    ogImage?: string;
    keywords?: string;
    noindex?: boolean;
  };
  /** 3.5: changes to a live page waiting for approval; the live page stays as it is until approved.
   *  3.7: also the working copy of a live page: the editor saves here, and only Publish changes what visitors see. */
  staged?: Partial<Pick<Page, "title" | "description" | "slug" | "blocks" | "mode" | "rawHtml" | "rawHtmlI18n" | "hideChrome" | "htmlForms" | "htmlScripts" | "seo" | "ab">>;
  /** 3.7: raised by every stored change; the editor's token for noticing someone else's changes. */
  rev?: number;
  /** 3.7: who last saved the working copy, and when. */
  stagedBy?: string;
  stagedAt?: string;
  /** 3.7: the mockup images this page was built from (shown next to the canvas). */
  mockup?: { desktop?: string; mobile?: string };
  /** 3.5: approval state of the draft or of the staged changes. */
  review?: { state: "requested" | "changes-requested"; by?: string; at: string; note?: string };
  /** 3.5: revision saved just before the last approved publish (one-click rollback). */
  lastPublishRevision?: string;
  updatedAt: string;
}

export interface NavItem {
  id: string;
  label: Localized;
  /** Internal slug (relative, no locale) or full external URL. */
  href: string;
  external?: boolean;
  /** Sub-links rendered as a dropdown/indent under this item (one level max). */
  children?: NavItem[];
}

export interface Post {
  id: string;
  slug: string;
  status: "published" | "draft";
  title: Localized;
  excerpt: Localized;
  cover: string;
  body: Localized; // rich HTML
  date: string;
  author: string;
  /** Scheduled publishing (see Page.publishAt). */
  publishAt?: string;
  /** Soft delete (see Page.trashed). */
  trashed?: boolean;
  trashedAt?: string;
  /** Taxonomy: lowercase slugs, filterable on the blog index (?cat= / ?tag=). */
  categories?: string[];
  tags?: string[];
  /** 3.5: changes to a live post waiting for approval (see Page.staged). */
  staged?: Partial<Pick<Post, "title" | "excerpt" | "cover" | "body" | "author" | "categories" | "tags">>;
  review?: { state: "requested" | "changes-requested"; by?: string; at: string; note?: string };
}

/**
 * Whether a page/post is visible to the public RIGHT NOW: published, or a
 * draft whose scheduled publishAt has passed. Evaluated at read time so
 * scheduling needs no cron — ideal on the edge. Trashed items are never live.
 */
export function isLive(item: { status: "published" | "draft"; publishAt?: string; trashed?: boolean }, now = new Date()): boolean {
  if (item.trashed) return false;
  if (item.status === "published") return true;
  return !!item.publishAt && item.publishAt <= now.toISOString();
}

/**
 * 3.7: whether a save keeps its changes in the page's working copy (`staged`) instead of its main content. The
 * main content is what visitors see: of a live page, of a page in the Trash that was live (it is live again
 * when restored) and of a draft whose schedule has passed. For someone who needs approval (`mayPublish` false),
 * a scheduled draft and a draft that already holds a working copy count too: their main content goes live by
 * itself, or is what was last approved.
 */
export function stagesEdits(item: { status: "published" | "draft"; publishAt?: string; staged?: unknown }, mayPublish: boolean, now = new Date()): boolean {
  if (isLive({ status: item.status, publishAt: item.publishAt }, now)) return true;
  return !mayPublish && (!!item.publishAt || !!item.staged);
}

export interface MediaItem {
  id: string;
  key: string; // R2 object key
  url: string; // public path (/api/media/<key>)
  filename: string;
  size: number;
  /** "image" (default), "video", or "audio" — drives previews and pickers. */
  kind?: "image" | "video" | "audio" | "font";
  /** AI-generated (or hand-written) alt text. */
  alt?: string;
  /** Semantic-search embedding of alt/filename (Workers AI bge-base). */
  embedding?: number[];
  uploadedAt: string;
  /** Library folder path, e.g. "brand/logos" ("" or absent = root). */
  folder?: string;
  /** Free-form labels for filtering. */
  tags?: string[];
  /** Display title (defaults to the file name). */
  title?: string;
}

export interface SiteSettings {
  brandName: string;
  phone: string;
  email: string;
  address: string;
  hours: string;
  /** Short kicker shown beside the header wordmark on wide screens. */
  headerTagline: Localized;
  footerTagline: Localized;
  licenseNote: Localized;
  serviceAreas: string[];
  social: { facebook: string; instagram: string; linkedin: string; youtube: string; x?: string; tiktok?: string; whatsapp?: string; telegram?: string; pinterest?: string };
  /** 3.8: picture logo (a media URL) shown instead of the text wordmark, and its height on the bar. */
  logo?: string;
  logoHeight?: "s" | "m" | "l";
  /** 3.8: menu in a side drawer (classic), on the bar, or on the bar under a centred logo. */
  headerLayout?: "drawer" | "inline" | "centered";
  /** 3.8: header over the first section (transparent until scrolled) or always solid above it. */
  headerMode?: "overlay" | "solid";
  /** 3.8: the header button (empty label hides it). */
  headerCta?: { label?: Localized; href?: string; hidden?: boolean };
  /** 3.8: thin bar above the header: a short message, contact details, social icons. */
  topBar?: { enabled?: boolean; text?: Localized; contact?: boolean; social?: boolean };
  /** 3.8: footer link columns (up to 4); without them the footer lists the menu. */
  footerColumns?: { title: Localized; links: { label: Localized; href: string }[] }[];
  footerStyle?: "dark" | "light";
  /** Active content locales (codes). Defaults to ["en","fr"] when unset. */
  locales?: string[];
  /** Advanced: raw HTML that REPLACES the built-in header/footer site-wide.
   *  Empty = use the built-in components (nav, language switcher, theme). */
  customHeaderHtml?: string;
  /** Owner signatures over custom header/footer HTML (see apps/web/src/lib/trusted-html.ts). */
  trustedHtmlSig?: { header?: string; footer?: string };
  customFooterHtml?: string;
  /** Blog comments (moderated — nothing shows before approval). Default on. */
  commentsEnabled?: boolean;
  /** Community forum at /forum (moderated threads + replies). Default OFF. */
  forumEnabled?: boolean;
  /** 3.5: team members' changes wait for the owner's approval before they go live. */
  requireApproval?: boolean;
}

export function tx(v: unknown, locale: Locale): string {
  if (typeof v === "string") return v;
  if (v && typeof v === "object") {
    const o = v as Record<string, string>;
    // Requested locale → default language → first non-empty translation.
    if (o[locale]?.trim()) return o[locale];
    if (o[defaultLocale]?.trim()) return o[defaultLocale];
    const first = Object.values(o).find((s) => typeof s === "string" && s.trim());
    return first ?? "";
  }
  return "";
}

// ─── Block schema (drives the generic editor + defaults) ────────────────
export type FieldType = "text" | "textarea" | "richtext" | "image" | "url" | "select" | "toggle" | "list";

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  localized?: boolean;
  options?: { value: string; label: string }[];
  /** For list fields: the schema of each item. */
  itemFields?: FieldDef[];
  addLabel?: string;
  /** The editor offers the site's own records for this field (3.8: "forms" lists the forms built in Forms). */
  source?: "forms";
  /** One-line help under the field. */
  help?: string;
}

export interface BlockDef {
  label: string;
  /** Icon name from components/Icon. */
  icon: string;
  fields: FieldDef[];
  defaults: () => Record<string, unknown>;
}

export type BlockType =
  | "slideshow"
  | "hero"
  | "header"
  | "richtext"
  | "image"
  | "imageText"
  | "cards"
  | "stats"
  | "steps"
  | "gallery"
  | "testimonials"
  // 4.0
  | "googleReviews"
  | "giftCard"
  | "cta"
  | "faq"
  | "contactForm"
  | "video"
  | "embed"
  | "beforeAfter"
  | "featuredProject"
  | "youtubeFeed"
  | "newsletter"
  | "payment"
  | "booking"
  | "html"
  | "spacer"
  | "columns"
  // 3.8
  | "buttons"
  | "pricing"
  | "team"
  | "logos"
  | "tabs"
  | "iconList"
  | "social"
  | "map"
  | "form"
  | "section"
  // 4.0: a section from the library, shared by every page that uses it (edit once, changes everywhere)
  | "synced"
  // 4.1.2: sections of sites built before EdgePress (KingsPro construction and the "lux" cabinetry design), so
  // those sites move over with every section still showing.
  | "feature"
  | "processFlow"
  | "luxHero"
  | "innerHero"
  | "trustBand"
  | "statement"
  | "showcase"
  | "splitBand"
  | "materialBand"
  | "leadBand"
  | "projectRows"
  | "processGrid"
  | "materialStory"
  | "pageEndCta"
  | "b2bBand"
  | "quotePage"
  | "catalog"
  | "exploreFeature";

const L = (en = "", fr = ""): Localized => ({ en, fr });

const ICON_OPTIONS = [
  "check", "shield", "hammer", "award", "home", "building", "tools", "star", "phone", "clock", "ruler", "hard-hat",
  "bolt", "leaf", "map-pin", "mail", "user", "lock", "chart", "grid", "info", "image", "quote", "list", "search",
].map((v) => ({ value: v, label: v }));
const BUTTON_VARIANTS = [
  { value: "primary", label: "Filled" }, { value: "secondary", label: "Outline" }, { value: "dark", label: "Dark" }, { value: "link", label: "Text link" },
];
const ALIGN_OPTIONS = [{ value: "start", label: "Start" }, { value: "center", label: "Center" }, { value: "end", label: "End" }];
/** Networks the social links block knows (icon + accessible name). */
export const SOCIAL_NETWORKS = ["facebook", "instagram", "linkedin", "youtube", "x", "tiktok", "whatsapp", "telegram", "pinterest", "email", "phone", "website"] as const;

export const BLOCKS: Record<BlockType, BlockDef> = {
  slideshow: {
    label: "Fullscreen slideshow (hero)",
    icon: "image",
    fields: [
      { key: "title", label: "Slogan (centered, faded)", type: "text", localized: true },
      {
        key: "certLogos",
        label: "Certification logos (upload the official badge images)",
        type: "list",
        addLabel: "Add logo",
        itemFields: [
          { key: "image", label: "Logo image (PNG/SVG)", type: "image" },
          { key: "label", label: "Name (accessibility only)", type: "text" },
          { key: "href", label: "Link (optional)", type: "url" },
        ],
      },
      { key: "buttonLabel", label: "Button label", type: "text", localized: true },
      { key: "buttonHref", label: "Button link", type: "url" },
      {
        key: "images",
        label: "Slides (full-screen photos, auto-rotate)",
        type: "list",
        addLabel: "Add slide",
        itemFields: [{ key: "image", label: "Image", type: "image" }],
      },
    ],
    defaults: () => ({ title: L(), certLogos: [], buttonLabel: L(), buttonHref: "", images: [] }),
  },
  hero: {
    label: "Hero banner",
    icon: "star",
    fields: [
      { key: "image", label: "Background image (also the video poster)", type: "image" },
      { key: "video", label: "Background video (optional, MP4/WebM from Media)", type: "image" },
      { key: "stars", label: "Show ★★★★★ rating line", type: "toggle" },
      { key: "eyebrow", label: "Eyebrow", type: "text", localized: true },
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "subtitle", label: "Subtitle", type: "textarea", localized: true },
      { key: "primaryLabel", label: "Primary button", type: "text", localized: true },
      { key: "primaryHref", label: "Primary link", type: "url" },
      { key: "secondaryLabel", label: "Secondary button", type: "text", localized: true },
      { key: "secondaryHref", label: "Secondary link", type: "url" },
    ],
    defaults: () => ({
      image: "",
      video: "",
      stars: false,
      eyebrow: L(),
      title: L("New page"),
      subtitle: L(),
      primaryLabel: L(),
      primaryHref: "",
      secondaryLabel: L(),
      secondaryHref: "",
    }),
  },
  header: {
    label: "Section header",
    icon: "list",
    fields: [
      { key: "eyebrow", label: "Eyebrow", type: "text", localized: true },
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "subtitle", label: "Subtitle", type: "textarea", localized: true },
      { key: "align", label: "Alignment", type: "select", options: [{ value: "center", label: "Center" }, { value: "left", label: "Left" }] },
    ],
    defaults: () => ({ eyebrow: L(), title: L("Section title"), subtitle: L(), align: "center" }),
  },
  richtext: {
    label: "Text",
    icon: "edit",
    fields: [{ key: "html", label: "Content", type: "richtext", localized: true }],
    defaults: () => ({ html: L("<p>Write something…</p>") }),
  },
  image: {
    label: "Image",
    icon: "image",
    fields: [
      { key: "image", label: "Image", type: "image" },
      { key: "caption", label: "Caption", type: "text", localized: true },
      { key: "rounded", label: "Rounded corners", type: "toggle" },
    ],
    defaults: () => ({ image: "", caption: L(), rounded: true }),
  },
  imageText: {
    label: "Image + text",
    icon: "building",
    fields: [
      { key: "image", label: "Image", type: "image" },
      { key: "flip", label: "Image on right", type: "toggle" },
      { key: "textFirst", label: "On phones and tablets, text before the picture", type: "toggle" },
      { key: "eyebrow", label: "Eyebrow", type: "text", localized: true },
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "body", label: "Body", type: "textarea", localized: true },
      {
        key: "bullets",
        label: "Bullet points",
        type: "list",
        addLabel: "Add bullet",
        itemFields: [{ key: "text", label: "Text", type: "text", localized: true }],
      },
      { key: "linkLabel", label: "Button label (optional)", type: "text", localized: true },
      { key: "linkHref", label: "Button link (optional)", type: "url" },
    ],
    defaults: () => ({ image: "", flip: false, eyebrow: L(), title: L("Heading"), body: L(), bullets: [], linkLabel: L(), linkHref: "" }),
  },
  cards: {
    label: "Feature cards",
    icon: "check",
    fields: [
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "subtitle", label: "Subtitle", type: "textarea", localized: true },
      {
        key: "items",
        label: "Cards",
        type: "list",
        addLabel: "Add card",
        itemFields: [
          { key: "icon", label: "Icon", type: "select", options: ICON_OPTIONS },
          { key: "title", label: "Title", type: "text", localized: true },
          { key: "text", label: "Text", type: "textarea", localized: true },
        ],
      },
    ],
    defaults: () => ({ title: L(), subtitle: L(), items: [] }),
  },
  stats: {
    label: "Stats bar",
    icon: "chart",
    fields: [
      { key: "raised", label: "Raised card (overlaps the section above)", type: "toggle" },
      {
        key: "items",
        label: "Stats",
        type: "list",
        addLabel: "Add stat",
        itemFields: [
          { key: "value", label: "Value", type: "text" },
          { key: "label", label: "Label", type: "text", localized: true },
        ],
      },
    ],
    defaults: () => ({ raised: false, items: [] }),
  },
  steps: {
    label: "Process steps",
    icon: "refresh",
    fields: [
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "subtitle", label: "Subtitle", type: "textarea", localized: true },
      {
        key: "items",
        label: "Steps",
        type: "list",
        addLabel: "Add step",
        itemFields: [
          { key: "step", label: "Number", type: "text" },
          { key: "title", label: "Title", type: "text", localized: true },
          { key: "text", label: "Text", type: "textarea", localized: true },
        ],
      },
    ],
    defaults: () => ({ title: L(), subtitle: L(), items: [] }),
  },
  gallery: {
    label: "Gallery / projects",
    icon: "image",
    fields: [
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "subtitle", label: "Subtitle", type: "textarea", localized: true },
      {
        key: "items",
        label: "Items",
        type: "list",
        addLabel: "Add item",
        itemFields: [
          { key: "image", label: "Image", type: "image" },
          { key: "title", label: "Title", type: "text", localized: true },
          { key: "caption", label: "Caption / location", type: "text", localized: true },
          { key: "href", label: "Links to (optional)", type: "url" },
        ],
      },
    ],
    defaults: () => ({ title: L(), subtitle: L(), items: [] }),
  },
  testimonials: {
    label: "Testimonials",
    icon: "quote",
    fields: [
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "subtitle", label: "Subtitle", type: "textarea", localized: true },
      { key: "showSchema", label: "Emit review structured data (only for REAL client reviews)", type: "toggle" },
      // 4.0: or the customer reviews the owner approved (Appointments › Reviews), newest first.
      { key: "source", label: "Show", type: "select", options: [{ value: "manual", label: "The testimonials below" }, { value: "reviews", label: "Approved customer reviews (Appointments › Reviews)" }] },
      { key: "count", label: "Number of reviews", type: "select", options: [{ value: "2", label: "2" }, { value: "4", label: "4" }, { value: "6", label: "6" }, { value: "8", label: "8" }] },
      { key: "minRating", label: "Lowest rating shown", type: "select", options: [{ value: "1", label: "All ratings" }, { value: "3", label: "★★★ and up" }, { value: "4", label: "★★★★ and up" }, { value: "5", label: "★★★★★ only" }] },
      {
        key: "items",
        label: "Testimonials",
        type: "list",
        addLabel: "Add testimonial",
        itemFields: [
          { key: "quote", label: "Quote", type: "textarea", localized: true },
          { key: "author", label: "Author", type: "text" },
          { key: "role", label: "Role / location", type: "text", localized: true },
          {
            key: "rating",
            label: "Star rating",
            type: "select",
            options: [
              { value: "5", label: "★★★★★" },
              { value: "4", label: "★★★★" },
              { value: "3", label: "★★★" },
            ],
          },
        ],
      },
    ],
    defaults: () => ({ title: L(), subtitle: L(), showSchema: false, source: "manual", count: "4", minRating: "1", items: [] }),
  },
  // 4.0: the business's Google rating and recent Google reviews (Appointments › Settings › Google Business), credited
  // to Google; without a Places API key, only the "Review us on Google" button.
  googleReviews: {
    label: "Google reviews",
    icon: "star",
    fields: [
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "count", label: "Number of reviews", type: "select", options: [{ value: "0", label: "Rating only" }, { value: "3", label: "3" }, { value: "5", label: "5" }] },
      { key: "minRating", label: "Lowest rating shown", type: "select", options: [{ value: "1", label: "All ratings" }, { value: "4", label: "★★★★ and up" }, { value: "5", label: "★★★★★ only" }] },
      { key: "button", label: "Show the “Review us on Google” button", type: "toggle" },
    ],
    defaults: () => ({ title: L("What our clients say on Google"), count: "3", minRating: "4", button: true }),
  },
  newsletter: {
    label: "Newsletter signup",
    icon: "mail",
    fields: [
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "subtitle", label: "Subtitle", type: "textarea", localized: true },
      { key: "placeholder", label: "Input placeholder", type: "text", localized: true },
      { key: "buttonLabel", label: "Button label", type: "text", localized: true },
    ],
    defaults: () => ({ title: L("Stay in the loop"), subtitle: L(), placeholder: L(), buttonLabel: L("Subscribe") }),
  },
  booking: {
    label: "Appointment booking",
    icon: "check",
    fields: [
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "subtitle", label: "Subtitle", type: "textarea", localized: true },
    ],
    defaults: () => ({ title: L("Book an appointment"), subtitle: L() }),
  },
  payment: {
    label: "Payment button (Stripe)",
    icon: "lock",
    fields: [
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "subtitle", label: "Subtitle", type: "textarea", localized: true },
      { key: "product", label: "Product name (on the receipt)", type: "text" },
      { key: "amount", label: "Price (e.g. 49 or 49.99)", type: "text" },
      {
        key: "currency", label: "Currency", type: "select",
        options: [
          { value: "usd", label: "USD" }, { value: "cad", label: "CAD" },
          { value: "eur", label: "EUR" }, { value: "gbp", label: "GBP" },
        ],
      },
      { key: "buttonLabel", label: "Button label", type: "text", localized: true },
    ],
    defaults: () => ({ title: L(), subtitle: L(), product: "My product", amount: "10", currency: "usd", buttonLabel: L("Buy now") }),
  },
  giftCard: {
    label: "Gift cards",
    icon: "star",
    fields: [
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "subtitle", label: "Subtitle", type: "textarea", localized: true },
      { key: "amounts", label: "Amounts offered (e.g. 25, 50, 100)", type: "text" },
      { key: "custom", label: "Let buyers choose another amount", type: "toggle" },
      { key: "min", label: "Lowest amount", type: "text" },
      { key: "max", label: "Highest amount", type: "text" },
      {
        key: "currency", label: "Currency", type: "select",
        options: [
          { value: "usd", label: "USD" }, { value: "cad", label: "CAD" },
          { value: "eur", label: "EUR" }, { value: "gbp", label: "GBP" },
        ],
      },
      { key: "note", label: "Terms shown under the form (optional)", type: "textarea", localized: true },
      { key: "balance", label: "Show “Check a balance”", type: "toggle" },
    ],
    defaults: () => ({ title: L("Give the gift of a visit"), subtitle: L("A gift card for any of our services, sent by email."), amounts: "25, 50, 100", custom: true, min: "10", max: "500", currency: "usd", note: L(), balance: true }),
  },
  cta: {
    label: "Call to action",
    icon: "arrow-right",
    fields: [
      { key: "eyebrow", label: "Eyebrow", type: "text", localized: true },
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "subtitle", label: "Subtitle", type: "textarea", localized: true },
      { key: "buttonLabel", label: "Button label", type: "text", localized: true },
      { key: "buttonHref", label: "Button link", type: "url" },
      { key: "image", label: "Background image (optional)", type: "image" },
      { key: "showContact", label: "Show phone & email", type: "toggle" },
    ],
    defaults: () => ({ eyebrow: L(), title: L("Ready to start?"), subtitle: L(), buttonLabel: L("Get a quote"), buttonHref: "/contact", image: "", showContact: false }),
  },
  faq: {
    label: "FAQ",
    icon: "info",
    fields: [
      { key: "title", label: "Title", type: "text", localized: true },
      {
        key: "items",
        label: "Questions",
        type: "list",
        addLabel: "Add question",
        itemFields: [
          { key: "q", label: "Question", type: "text", localized: true },
          { key: "a", label: "Answer", type: "textarea", localized: true },
        ],
      },
    ],
    defaults: () => ({ title: L("FAQ"), items: [] }),
  },
  contactForm: {
    label: "Contact form",
    icon: "mail",
    fields: [
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "subtitle", label: "Subtitle", type: "textarea", localized: true },
      { key: "fields", label: "Questions", type: "select", options: [{ value: "short", label: "Short: name, phone, email, message" }, { value: "full", label: "Detailed: also city, budget, timeline and best times to call" }] },
    ],
    // Forms made before 4.0 have no "fields" and keep the detailed form.
    defaults: () => ({ title: L("Get in touch"), subtitle: L(), fields: "short" }),
  },
  video: {
    label: "Video",
    icon: "image",
    fields: [
      { key: "src", label: "Video (upload or URL)", type: "image" },
      { key: "poster", label: "Poster image (optional)", type: "image" },
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "caption", label: "Caption", type: "text", localized: true },
      { key: "autoplay", label: "Autoplay (muted)", type: "toggle" },
      { key: "loop", label: "Loop", type: "toggle" },
    ],
    defaults: () => ({ src: "", poster: "", title: L(), caption: L(), autoplay: false, loop: false }),
  },
  beforeAfter: {
    label: "Before / After",
    icon: "image",
    fields: [
      { key: "beforeImage", label: "Before image", type: "image" },
      { key: "afterImage", label: "After image", type: "image" },
      { key: "beforeLabel", label: "Before label", type: "text", localized: true },
      { key: "afterLabel", label: "After label", type: "text", localized: true },
    ],
    defaults: () => ({
      beforeImage: "",
      afterImage: "",
      beforeLabel: L("Before", "Avant"),
      afterLabel: L("After", "Après"),
    }),
  },
  embed: {
    label: "Social embed (YouTube, Instagram, X…)",
    icon: "arrow-up-right",
    fields: [
      { key: "url", label: "Post / video URL", type: "url" },
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "caption", label: "Caption", type: "text", localized: true },
    ],
    defaults: () => ({ url: "", title: L(), caption: L() }),
  },
  youtubeFeed: {
    label: "Latest YouTube videos (auto-updating)",
    icon: "image",
    fields: [
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "subtitle", label: "Subtitle", type: "textarea", localized: true },
      { key: "channelId", label: "YouTube channel ID (starts with UC…)", type: "text" },
      {
        key: "count",
        label: "How many videos",
        type: "select",
        options: [
          { value: "3", label: "3" },
          { value: "6", label: "6" },
        ],
      },
    ],
    defaults: () => ({ title: L("From our YouTube channel"), subtitle: L(), channelId: "", count: "3" }),
  },
  featuredProject: {
    label: "Featured / active project",
    icon: "hard-hat",
    fields: [
      { key: "statusLabel", label: "Status badge (e.g. Active Project · In Progress)", type: "text", localized: true },
      { key: "title", label: "Project title", type: "text", localized: true },
      { key: "location", label: "Location", type: "text", localized: true },
      { key: "body", label: "Storyline", type: "textarea", localized: true },
      { key: "image", label: "Main image", type: "image" },
      { key: "videoUrl", label: "YouTube video URL (optional — shows instead of image)", type: "url" },
      { key: "href", label: "Project link", type: "url" },
      { key: "ctaLabel", label: "Link label", type: "text", localized: true },
    ],
    defaults: () => ({
      statusLabel: L("Active Project · In Progress", "Projet en cours"),
      title: L("Featured project"),
      location: L(),
      body: L(),
      image: "",
      videoUrl: "",
      href: "",
      ctaLabel: L("View project", "Voir le projet"),
    }),
  },
  // ─── 3.8 ───────────────────────────────────────────────
  buttons: {
    label: "Buttons",
    icon: "arrow-right",
    fields: [
      { key: "items", label: "Buttons", type: "list", addLabel: "Add button", itemFields: [
        { key: "label", label: "Label", type: "text", localized: true },
        { key: "href", label: "Link", type: "url" },
        { key: "variant", label: "Style", type: "select", options: BUTTON_VARIANTS },
        { key: "newTab", label: "Open in a new tab", type: "toggle" },
      ] },
      { key: "align", label: "Alignment", type: "select", options: ALIGN_OPTIONS },
      { key: "size", label: "Size", type: "select", options: [{ value: "m", label: "Normal" }, { value: "s", label: "Small" }, { value: "l", label: "Large" }] },
    ],
    defaults: () => ({ items: [{ label: L("Get in touch"), href: "/contact", variant: "primary", newTab: false }], align: "start", size: "m" }),
  },
  pricing: {
    label: "Pricing plans",
    icon: "chart",
    fields: [
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "subtitle", label: "Subtitle", type: "textarea", localized: true },
      { key: "plans", label: "Plans", type: "list", addLabel: "Add plan", itemFields: [
        { key: "name", label: "Name", type: "text", localized: true },
        { key: "price", label: "Price", type: "text", localized: true },
        { key: "period", label: "Per (month, visit…)", type: "text", localized: true },
        { key: "description", label: "Description", type: "textarea", localized: true },
        { key: "features", label: "Features (one per line)", type: "textarea", localized: true },
        { key: "buttonLabel", label: "Button label", type: "text", localized: true },
        { key: "buttonHref", label: "Button link", type: "url" },
        { key: "highlight", label: "Highlight this plan", type: "toggle" },
      ] },
    ],
    defaults: () => ({ title: L("Plans"), subtitle: L(), plans: [
      { name: L("Basic"), price: L("$49"), period: L("month"), description: L(), features: L("One visit\nEmail support"), buttonLabel: L("Choose"), buttonHref: "/contact", highlight: false },
      { name: L("Plus"), price: L("$99"), period: L("month"), description: L(), features: L("Two visits\nPriority support"), buttonLabel: L("Choose"), buttonHref: "/contact", highlight: true },
    ] }),
  },
  team: {
    label: "Team",
    icon: "user",
    fields: [
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "subtitle", label: "Subtitle", type: "textarea", localized: true },
      { key: "members", label: "People", type: "list", addLabel: "Add person", itemFields: [
        { key: "image", label: "Photo", type: "image" },
        { key: "name", label: "Name", type: "text", localized: true },
        { key: "role", label: "Role", type: "text", localized: true },
        { key: "bio", label: "Short bio", type: "textarea", localized: true },
        { key: "href", label: "Profile link", type: "url" },
      ] },
    ],
    defaults: () => ({ title: L("Our team"), subtitle: L(), members: [{ image: "", name: L("Name"), role: L("Role"), bio: L(), href: "" }] }),
  },
  logos: {
    label: "Logo strip",
    icon: "grid",
    fields: [
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "items", label: "Logos", type: "list", addLabel: "Add logo", itemFields: [
        { key: "image", label: "Logo", type: "image" },
        { key: "alt", label: "Name", type: "text", localized: true },
        { key: "href", label: "Link", type: "url" },
      ] },
      { key: "grayscale", label: "Grey until hovered", type: "toggle" },
    ],
    defaults: () => ({ title: L("Trusted by"), items: [], grayscale: true }),
  },
  tabs: {
    label: "Tabs",
    icon: "list",
    fields: [
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "items", label: "Tabs", type: "list", addLabel: "Add tab", itemFields: [
        { key: "label", label: "Tab name", type: "text", localized: true },
        { key: "content", label: "Content", type: "richtext", localized: true },
      ] },
    ],
    defaults: () => ({ title: L(), items: [{ label: L("First"), content: L("<p>Content of the first tab.</p>") }, { label: L("Second"), content: L("<p>Content of the second tab.</p>") }] }),
  },
  iconList: {
    label: "Icon list",
    icon: "check",
    fields: [
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "columns", label: "Columns", type: "select", options: [{ value: "1", label: "1" }, { value: "2", label: "2" }, { value: "3", label: "3" }] },
      { key: "items", label: "Items", type: "list", addLabel: "Add item", itemFields: [
        { key: "icon", label: "Icon", type: "select", options: ICON_OPTIONS },
        { key: "title", label: "Title", type: "text", localized: true },
        { key: "text", label: "Text", type: "textarea", localized: true },
      ] },
    ],
    defaults: () => ({ title: L(), columns: "2", items: [{ icon: "check", title: L("Fast"), text: L() }, { icon: "shield", title: L("Insured"), text: L() }] }),
  },
  social: {
    label: "Social links",
    icon: "star",
    fields: [
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "links", label: "Links", type: "list", addLabel: "Add link", itemFields: [
        { key: "network", label: "Network", type: "select", options: SOCIAL_NETWORKS.map((v) => ({ value: v, label: v })) },
        { key: "href", label: "Address", type: "url" },
      ] },
      { key: "align", label: "Alignment", type: "select", options: ALIGN_OPTIONS },
    ],
    defaults: () => ({ title: L(), links: [{ network: "instagram", href: "" }], align: "center" }),
  },
  map: {
    label: "Map",
    icon: "map-pin",
    fields: [
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "address", label: "Address or place", type: "text", help: "Empty uses the address in Settings. The map is shown by Google Maps." },
      { key: "zoom", label: "Zoom", type: "select", options: [{ value: "12", label: "City" }, { value: "15", label: "Street" }, { value: "17", label: "Building" }] },
      { key: "height", label: "Height", type: "select", options: [{ value: "s", label: "Small" }, { value: "m", label: "Medium" }, { value: "l", label: "Large" }] },
    ],
    defaults: () => ({ title: L(), address: "", zoom: "15", height: "m" }),
  },
  form: {
    label: "Form (from Forms)",
    icon: "mail",
    fields: [
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "subtitle", label: "Subtitle", type: "textarea", localized: true },
      { key: "form", label: "Form", type: "text", source: "forms", help: "Build forms in Forms; answers arrive there and by email." },
    ],
    defaults: () => ({ title: L(), subtitle: L(), form: "" }),
  },
  section: {
    label: "Exact section (HTML + CSS)",
    icon: "code",
    fields: [
      { key: "html", label: "HTML", type: "textarea" },
      { key: "css", label: "CSS (applies to this section only)", type: "textarea", help: "Scripts, forms and links to other style sheets are removed. Pictures and SVG drawings are kept." },
    ],
    defaults: () => ({ html: "<div class=\"box\"><h2>Title</h2><p>Text</p></div>", css: ".box{padding:3rem 1.5rem;text-align:center}" }),
  },
  synced: {
    label: "Synced section",
    icon: "list",
    // Edited in its own panel (the section's blocks); data.ref names the library section.
    fields: [],
    defaults: () => ({ ref: "" }),
  },
  html: {
    label: "Custom HTML / embed",
    icon: "edit",
    fields: [{ key: "code", label: "HTML code", type: "textarea" }],
    defaults: () => ({ code: "" }),
  },
  spacer: {
    label: "Spacer",
    icon: "chevron-down",
    fields: [
      {
        key: "size",
        label: "Height",
        type: "select",
        options: [
          { value: "sm", label: "Small" },
          { value: "md", label: "Medium" },
          { value: "lg", label: "Large" },
        ],
      },
    ],
    defaults: () => ({ size: "md" }),
  },
  columns: {
    label: "Columns (blocks side by side)",
    icon: "board",
    fields: [
      {
        key: "layout",
        label: "Columns",
        type: "select",
        options: [
          { value: "1-1", label: "2 equal" },
          { value: "1-2", label: "2: narrow + wide" },
          { value: "2-1", label: "2: wide + narrow" },
          { value: "1-3", label: "2: quarter + three quarters" },
          { value: "3-1", label: "2: three quarters + quarter" },
          { value: "2-3", label: "2: 40% + 60%" },
          { value: "3-2", label: "2: 60% + 40%" },
          { value: "1-1-1", label: "3 equal" },
          { value: "1-2-1", label: "3: wide middle" },
          { value: "2-1-1", label: "3: wide first" },
          { value: "1-1-2", label: "3: wide last" },
          { value: "1-1-1-1", label: "4 equal" },
        ],
      },
      { key: "gap", label: "Space between columns", type: "select", options: [{ value: "s", label: "Small" }, { value: "m", label: "Medium" }, { value: "l", label: "Large" }] },
      { key: "valign", label: "Vertical alignment", type: "select", options: [{ value: "start", label: "Top" }, { value: "center", label: "Middle" }, { value: "end", label: "Bottom" }] },
      { key: "stack", label: "Stack the columns on", type: "select", options: [{ value: "mobile", label: "Mobile" }, { value: "tablet", label: "Tablet and mobile" }] },
      { key: "reverse", label: "Last column first when stacked", type: "toggle" },
    ],
    defaults: () => ({
      layout: "1-1", gap: "m", valign: "start", stack: "mobile",
      columns: [
        { blocks: [{ id: Math.random().toString(36).slice(2, 10), type: "richtext", data: { html: { en: "<h3>Title</h3><p>Write something here.</p>", fr: "" } } }] },
        { blocks: [{ id: Math.random().toString(36).slice(2, 10), type: "image", data: { image: "", caption: { en: "", fr: "" }, rounded: true } }] },
      ],
    }),
  },
  // 4.1.2: legacy KingsPro sections (same fields as on the original sites).
  feature: {
    label: "Feature band (photo + text)",
    icon: "image",
    fields: [
      { key: "image", label: "Photo", type: "image" },
      { key: "layout", label: "Layout", type: "select", options: [{ value: "split", label: "Split (photo beside text)" }, { value: "overlay", label: "Overlay (text on a full photo)" }] },
      { key: "flip", label: "Photo on right (split only)", type: "toggle" },
      { key: "eyebrow", label: "Eyebrow", type: "text", localized: true },
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "body", label: "Body", type: "textarea", localized: true },
      {
        key: "bullets",
        label: "Bullet points",
        type: "list",
        addLabel: "Add bullet",
        itemFields: [{ key: "text", label: "Text", type: "text", localized: true }],
      },
      { key: "ctaLabel", label: "Button label (optional)", type: "text", localized: true },
      { key: "ctaHref", label: "Button link (optional)", type: "url" },
    ],
    defaults: () => ({ image: "", layout: "split", flip: false, eyebrow: L(), title: L("Heading"), body: L(), bullets: [], ctaLabel: L(), ctaHref: "" }),
  },
  processFlow: {
    label: "Process flow (editorial numbered rows)",
    icon: "list",
    fields: [
      { key: "eyebrow", label: "Eyebrow", type: "text", localized: true },
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "body", label: "Intro paragraph", type: "textarea", localized: true },
      { key: "ctaLabel", label: "Button label (optional)", type: "text", localized: true },
      { key: "ctaHref", label: "Button link (optional)", type: "url" },
      {
        key: "items",
        label: "Steps",
        type: "list",
        addLabel: "Add step",
        itemFields: [
          { key: "image", label: "Photo", type: "image" },
          { key: "number", label: "Number (e.g. 01)", type: "text" },
          { key: "title", label: "Title", type: "text", localized: true },
          { key: "text", label: "Text", type: "textarea", localized: true },
        ],
      },
    ],
    defaults: () => ({ eyebrow: L(), title: L("How we work"), body: L(), ctaLabel: L(), ctaHref: "", items: [] }),
  },

  luxHero: {
    label: "Lux hero (full-bleed)",
    icon: "star",
    fields: [
      { key: "image", label: "Background image", type: "image" },
      { key: "eyebrow", label: "Eyebrow", type: "text", localized: true },
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "body", label: "Body", type: "textarea", localized: true },
      { key: "cta1Label", label: "Primary button", type: "text", localized: true },
      { key: "cta1Href", label: "Primary link", type: "url" },
      { key: "cta2Label", label: "Secondary button", type: "text", localized: true },
      { key: "cta2Href", label: "Secondary link", type: "url" },
      { key: "scrollLabel", label: "Scroll hint", type: "text", localized: true },
    ],
    defaults: () => ({ image: "", eyebrow: L(), title: L("Heading"), body: L(), cta1Label: L(), cta1Href: "/contact", cta2Label: L(), cta2Href: "", scrollLabel: L() }),
  },
  innerHero: {
    label: "Inner page hero",
    icon: "star",
    fields: [
      { key: "image", label: "Background image (optional — overlay style)", type: "image" },
      { key: "eyebrow", label: "Eyebrow", type: "text", localized: true },
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "body", label: "Body", type: "textarea", localized: true },
    ],
    defaults: () => ({ image: "", eyebrow: L(), title: L("Page title"), body: L() }),
  },
  trustBand: {
    label: "Trust band (numbered)",
    icon: "check",
    fields: [
      { key: "items", label: "Items", type: "list", addLabel: "Add item", itemFields: [{ key: "text", label: "Text", type: "text", localized: true }] },
    ],
    defaults: () => ({ items: [] }),
  },
  statement: {
    label: "Editorial statement",
    icon: "quote",
    fields: [
      { key: "eyebrow", label: "Eyebrow", type: "text", localized: true },
      { key: "title", label: "Statement", type: "textarea", localized: true },
      { key: "body", label: "Body", type: "textarea", localized: true },
    ],
    defaults: () => ({ eyebrow: L(), title: L("A statement"), body: L() }),
  },
  showcase: {
    label: "Project showcase (triptych)",
    icon: "image",
    fields: [
      { key: "eyebrow", label: "Eyebrow", type: "text", localized: true },
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "body", label: "Body", type: "textarea", localized: true },
      { key: "linkLabel", label: "Link label", type: "text", localized: true },
      { key: "linkHref", label: "Link", type: "url" },
      {
        key: "items", label: "Projects", type: "list", addLabel: "Add project",
        itemFields: [
          { key: "image", label: "Image", type: "image" },
          { key: "name", label: "Name", type: "text", localized: true },
          { key: "meta", label: "Meta / location", type: "text", localized: true },
          { key: "href", label: "Links to", type: "url" },
        ],
      },
    ],
    defaults: () => ({ eyebrow: L(), title: L("Selected work"), body: L(), linkLabel: L(), linkHref: "", items: [] }),
  },
  splitBand: {
    label: "Split band (image + copy)",
    icon: "building",
    fields: [
      { key: "image", label: "Image", type: "image" },
      { key: "layout", label: "Layout", type: "select", options: [{ value: "split", label: "Split (side by side)" }, { value: "overlay", label: "Overlay (text on image)" }] },
      { key: "flip", label: "Image on right (split only)", type: "toggle" },
      { key: "eyebrow", label: "Eyebrow", type: "text", localized: true },
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "body", label: "Body", type: "textarea", localized: true },
      { key: "ctaLabel", label: "Button label", type: "text", localized: true },
      { key: "ctaHref", label: "Button link", type: "url" },
    ],
    defaults: () => ({ image: "", layout: "split", flip: false, eyebrow: L(), title: L("Heading"), body: L(), ctaLabel: L(), ctaHref: "" }),
  },
  materialBand: {
    label: "Material band (headline + feature)",
    icon: "image",
    fields: [
      { key: "eyebrow", label: "Eyebrow", type: "text", localized: true },
      { key: "title", label: "Headline (numbers auto-styled)", type: "textarea", localized: true },
      { key: "body", label: "Body", type: "textarea", localized: true },
      { key: "ctaLabel", label: "Button label", type: "text", localized: true },
      { key: "ctaHref", label: "Button link", type: "url" },
      { key: "image", label: "Feature image", type: "image" },
    ],
    defaults: () => ({ eyebrow: L(), title: L("Headline"), body: L(), ctaLabel: L(), ctaHref: "", image: "" }),
  },
  leadBand: {
    label: "Lead band (call to action)",
    icon: "arrow-right",
    fields: [
      { key: "eyebrow", label: "Eyebrow", type: "text", localized: true },
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "body", label: "Body", type: "textarea", localized: true },
      { key: "ctaLabel", label: "Button label", type: "text", localized: true },
      { key: "ctaHref", label: "Button link", type: "url" },
    ],
    defaults: () => ({ eyebrow: L(), title: L("Let's talk"), body: L(), ctaLabel: L("Start your project"), ctaHref: "/contact" }),
  },
  projectRows: {
    label: "Project rows (alternating)",
    icon: "image",
    fields: [
      { key: "eyebrow", label: "Eyebrow", type: "text", localized: true },
      { key: "title", label: "Intro title", type: "text", localized: true },
      { key: "body", label: "Intro body", type: "textarea", localized: true },
      {
        key: "items", label: "Projects", type: "list", addLabel: "Add project",
        itemFields: [
          { key: "image", label: "Image", type: "image" },
          { key: "name", label: "Name", type: "text", localized: true },
          { key: "meta", label: "Meta / location", type: "text", localized: true },
        ],
      },
    ],
    defaults: () => ({ eyebrow: L(), title: L("Selected work"), body: L(), items: [] }),
  },
  processGrid: {
    label: "Process steps (editorial)",
    icon: "tools",
    fields: [
      { key: "heroImage", label: "Hero image", type: "image" },
      { key: "eyebrow", label: "Eyebrow", type: "text", localized: true },
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "body", label: "Body", type: "textarea", localized: true },
      {
        key: "items", label: "Steps", type: "list", addLabel: "Add step",
        itemFields: [
          { key: "image", label: "Image", type: "image" },
          { key: "number", label: "Number (e.g. 01)", type: "text" },
          { key: "title", label: "Title", type: "text", localized: true },
          { key: "body", label: "Body", type: "textarea", localized: true },
        ],
      },
    ],
    defaults: () => ({ heroImage: "", eyebrow: L(), title: L("Our process"), body: L(), items: [] }),
  },
  materialStory: {
    label: "Material story (image + case study)",
    icon: "image",
    fields: [
      { key: "variant", label: "Layout", type: "select", options: [{ value: "paint", label: "Copy left, image right" }, { value: "wood", label: "Image left, copy right" }] },
      { key: "number", label: "Number (e.g. 01)", type: "text" },
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "body", label: "Body", type: "textarea", localized: true },
      { key: "ctaLabel", label: "Button label", type: "text", localized: true },
      { key: "ctaHref", label: "Button link", type: "url" },
      { key: "image", label: "Case-study image", type: "image" },
      { key: "captionLabel", label: "Image tag (small)", type: "text", localized: true },
      { key: "caption", label: "Image caption", type: "text", localized: true },
    ],
    defaults: () => ({ variant: "paint", number: "01", title: L("Material"), body: L(), ctaLabel: L(), ctaHref: "", image: "", captionLabel: L(), caption: L() }),
  },
  pageEndCta: {
    label: "Page-end CTA (band)",
    icon: "arrow-right",
    fields: [
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "ctaLabel", label: "Button label", type: "text", localized: true },
      { key: "ctaHref", label: "Button link", type: "url" },
    ],
    defaults: () => ({ title: L("Bring us the room you have in mind."), ctaLabel: L("Book a free consultation"), ctaHref: "/contact" }),
  },
  b2bBand: {
    label: "Trade / B2B band",
    icon: "building",
    fields: [
      { key: "eyebrow", label: "Eyebrow", type: "text", localized: true },
      { key: "title", label: "Title", type: "text", localized: true },
      {
        key: "items", label: "Capabilities", type: "list", addLabel: "Add capability",
        itemFields: [
          { key: "image", label: "Image", type: "image" },
          { key: "title", label: "Title", type: "text", localized: true },
          { key: "text", label: "Text", type: "textarea", localized: true },
        ],
      },
      { key: "ctaLabel", label: "Button label", type: "text", localized: true },
      { key: "ctaHref", label: "Button link", type: "url" },
    ],
    defaults: () => ({ eyebrow: L(), title: L("Your manufacturing partner"), items: [], ctaLabel: L(), ctaHref: "/contact" }),
  },
  quotePage: {
    label: "Consultation page (form)",
    icon: "phone",
    fields: [
      { key: "eyebrow", label: "Eyebrow", type: "text", localized: true },
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "body", label: "Body", type: "textarea", localized: true },
    ],
    defaults: () => ({ eyebrow: L("Design service"), title: L("Book a free design consultation"), body: L() }),
  },
  catalog: {
    label: "Product catalogue grid",
    icon: "image",
    fields: [
      { key: "title", label: "Group title", type: "text", localized: true },
      { key: "subtitle", label: "Subtitle / description", type: "textarea", localized: true },
      {
        key: "items",
        label: "Products (add / reorder / hide each one)",
        type: "list",
        addLabel: "Add product",
        itemFields: [
          { key: "image", label: "Image (SVG or PNG)", type: "image" },
          { key: "name", label: "Name", type: "text", localized: true },
          { key: "code", label: "Code", type: "text" },
          { key: "tag", label: "Tag / style", type: "text", localized: true },
          { key: "hidden", label: "Hide from site", type: "toggle" },
        ],
      },
    ],
    defaults: () => ({ title: L(), subtitle: L(), items: [] }),
  },
  // 4.1.2: the band the KingsPro cabinetry home page always ended with (it was in the code, not in the page).
  exploreFeature: {
    label: "Explore band (copy + photo)",
    icon: "image",
    fields: [
      { key: "eyebrow", label: "Eyebrow", type: "text", localized: true },
      { key: "title", label: "Title", type: "text", localized: true },
      { key: "body", label: "Body", type: "textarea", localized: true },
      { key: "ctaLabel", label: "Link label", type: "text", localized: true },
      { key: "ctaHref", label: "Link", type: "url" },
      { key: "image", label: "Photo", type: "image" },
      { key: "imageAlt", label: "Photo description (alt)", type: "text", localized: true },
    ],
    defaults: () => ({ eyebrow: L("Specification library"), title: L("Understand each choice before design begins."), body: L(), ctaLabel: L("Explore"), ctaHref: "/", image: "", imageAlt: L() }),
  },
};

export const BLOCK_ORDER: BlockType[] = [
  "slideshow", "hero", "header", "richtext", "imageText", "cards", "stats", "steps",
  "featuredProject", "gallery", "beforeAfter", "testimonials", "googleReviews", "youtubeFeed", "faq", "cta", "contactForm", "newsletter", "payment", "giftCard", "booking", "image", "video", "embed", "html", "spacer", "columns",
  "buttons", "pricing", "team", "logos", "tabs", "iconList", "social", "map", "form", "section",
];

/**
 * Converts a social/video URL into an embeddable iframe source.
 * Supports YouTube, Vimeo, Instagram, TikTok, X/Twitter, Facebook, Google Maps.
 */
export function embedSrc(url: string): { src: string; aspect: "video" | "square" | "tall" } | null {
  const u = url.trim();
  if (!u) return null;
  let m = u.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{6,})/);
  if (m) return { src: `https://www.youtube.com/embed/${m[1]}`, aspect: "video" };
  m = u.match(/vimeo\.com\/(\d+)/);
  if (m) return { src: `https://player.vimeo.com/video/${m[1]}`, aspect: "video" };
  m = u.match(/instagram\.com\/(?:p|reel|tv)\/([\w-]+)/);
  if (m) return { src: `https://www.instagram.com/p/${m[1]}/embed`, aspect: "tall" };
  m = u.match(/tiktok\.com\/@[\w.-]+\/video\/(\d+)/);
  if (m) return { src: `https://www.tiktok.com/embed/v2/${m[1]}`, aspect: "tall" };
  if (/(?:twitter\.com|x\.com)\/\w+\/status\/\d+/.test(u))
    return { src: `https://twitframe.com/show?url=${encodeURIComponent(u)}`, aspect: "square" };
  if (/facebook\.com\//.test(u))
    return { src: `https://www.facebook.com/plugins/post.php?href=${encodeURIComponent(u)}&width=500`, aspect: "square" };
  if (/google\.[a-z.]+\/maps|maps\.app\.goo/.test(u)) return { src: u, aspect: "video" };
  return null;
}

/** True when a media URL points at a video file. */
export function isVideoUrl(url: string): boolean {
  return /\.(mp4|webm|mov|m4v|ogv)(\?|$)/i.test(url);
}

// ─── SEO settings ───────────────────────────────────────
export interface SeoSettings {
  /** Tracking & verification codes — injected site-wide automatically. */
  ga4Id: string; // G-XXXX
  gtmId: string; // GTM-XXXX
  fbPixelId: string;
  googleVerification: string;
  bingVerification: string;
  /** Default social-share image for pages without their own. */
  defaultOgImage: string;
  /** LocalBusiness structured data (JSON-LD), built from these + site settings. */
  business: {
    type: string; // e.g. GeneralContractor, HomeAndConstructionBusiness
    priceRange: string; // e.g. $$$
    latitude: string;
    longitude: string;
    openingHours: string; // e.g. Mo-Fr 08:00-18:00
  };
  /** IndexNow: instant indexing pings to Bing/Yandex/etc. on publish. */
  indexNowKey: string;
  autoIndexNow: boolean;
}

export const DEFAULT_SEO: SeoSettings = {
  ga4Id: "",
  gtmId: "",
  fbPixelId: "",
  googleVerification: "",
  bingVerification: "",
  defaultOgImage: "",
  business: {
    type: "Organization",
    priceRange: "$$$",
    latitude: "",
    longitude: "",
    openingHours: "Mo-Fr 08:00-18:00",
  },
  indexNowKey: "",
  autoIndexNow: true,
};

export function newBlock(type: BlockType): Block {
  return { id: Math.random().toString(36).slice(2, 10), type, data: BLOCKS[type].defaults() };
}

/** The HTML to render for a mode:"html" page in a given locale: a per-locale
 *  override when present, otherwise the shared rawHtml. Empty string if neither
 *  is set. Keep this the single source of truth for both render and preview. */
export function pickRawHtml(page: Pick<Page, "rawHtml" | "rawHtmlI18n">, locale: string): string {
  const localized = page.rawHtmlI18n?.[locale];
  return (typeof localized === "string" && localized) || page.rawHtml || "";
}

// ─── Theme (Appearance) ─────────────────────────────────
export interface ThemeColors {
  brand: string;
  brandDark: string;
  brandSoft: string;
  accent: string;
  accentDark: string;
  accentSoft: string;
  /** Text/icon colour ON an accent surface (primary buttons). Defaults to
   *  white — set it dark when the accent itself is light (mint, yellow…). */
  accentInk?: string;
  /** Heading text colour on the page background. Separate from `brand` (which
   *  is also a dark-section BACKGROUND) so a dark theme can have light
   *  headings. Defaults to `brand`, so existing themes are unchanged. */
  heading?: string;
  /** Page background — the canvas behind all content (body). */
  bg: string;
  /** Surface — cards, panels, inputs and "white" sections sit on this. */
  surface: string;
  sand: string;
  cream: string;
  ink: string;
  inkSoft: string;
  line: string;
  lineDark: string;
}

export type FontPair = "modern" | "elegant" | "bold" | "minimal" | "editorial" | "lux";
export type ThemeRadius = "sharp" | "soft" | "round";
export type HeaderStyle = "light" | "dark";

export interface ThemeSettings {
  preset: string;
  colors: ThemeColors;
  fontPair: FontPair;
  radius: ThemeRadius;
  headerStyle: HeaderStyle;
  /** Site-wide custom CSS (the "Additional CSS" / Blogger template analog),
   *  appended to the live theme stylesheet. */
  customCss?: string;
  /** Site-wide custom code (scripts, chat widgets, embeds…) injected before
   *  </body> on every public page. Owner-provided raw HTML. */
  customBodyHtml?: string;
  /** Owner signature over customBodyHtml. */
  customBodyHtmlSig?: string;
  /** 3.8: fonts uploaded to Media (woff2, woff, ttf, otf) used instead of the pair for headings and/or text. */
  customFonts?: { display?: ThemeFont; body?: ThemeFont };
  /** 3.8: page width, card shadows, button text, heading weight and base text size. */
  tokens?: ThemeTokens;
}

export interface ThemeFont { family: string; url: string }
export interface ThemeTokens {
  container?: "narrow" | "default" | "wide";
  shadow?: "none" | "soft" | "strong";
  buttonCase?: "upper" | "normal";
  headingWeight?: "500" | "600" | "700" | "800";
  baseSize?: "15" | "16" | "17" | "18";
}

export const FONT_PAIRS: Record<FontPair, { label: string; display: string; body: string }> = {
  modern: { label: "Modern (Jakarta + Inter)", display: "var(--font-jakarta)", body: "var(--font-inter)" },
  elegant: { label: "Elegant (Playfair + Lora)", display: "var(--font-playfair)", body: "var(--font-lora)" },
  bold: { label: "Bold (Space Grotesk + Manrope)", display: "var(--font-grotesk)", body: "var(--font-manrope)" },
  minimal: { label: "Minimal (Poppins)", display: "var(--font-poppins)", body: "var(--font-poppins)" },
  editorial: { label: "Editorial (Fraunces + Poppins)", display: "var(--font-fraunces)", body: "var(--font-poppins)" },
  // 4.1.2: the KingsPro cabinetry design. The two fonts are bundled (public/fonts/lux) and load with /lux.css.
  lux: { label: "Lux (Cormorant Garamond + Manrope)", display: "var(--font-cormorant)", body: "var(--font-manrope)" },
};

export const RADII: Record<ThemeRadius, { label: string; btn: string; card: string }> = {
  sharp: { label: "Sharp", btn: "0.25rem", card: "0.4rem" },
  soft: { label: "Soft", btn: "0.6rem", card: "1rem" },
  round: { label: "Round", btn: "999px", card: "1.4rem" },
};

/** EdgePress brand — deep slate + electric indigo: a clean, modern developer-
 *  product palette (near-black slate, vivid indigo accent, soft rounded UI). */
export const DEFAULT_THEME: ThemeSettings = {
  preset: "slate-indigo",
  colors: {
    brand: "#1e243b",
    brandDark: "#141829",
    brandSoft: "#e7e9f5",
    // Nudged darker from #6366f1: white-on-accent was 4.47:1, just under the
    // WCAG AA 4.5 floor for the primary button. 5.02:1 at the same hue.
    accent: "#5b5bef",
    accentDark: "#4f46e5",
    accentSoft: "#e6e7ff",
    bg: "#ffffff",
    surface: "#ffffff",
    sand: "#f5f6fb",
    cream: "#fbfbfe",
    ink: "#1a1c2b",
    inkSoft: "#666b85",
    line: "#e6e7f0",
    lineDark: "#2c3350",
  },
  fontPair: "modern",
  radius: "soft",
  headerStyle: "dark",
};

/**
 * A theme in the gallery. A theme is the WHOLE design — palette, typography and
 * shape — not just a palette, so applying one actually changes how the site
 * reads. Every field except the colours is optional and falls back to the
 * site's current setting.
 */
export interface ThemePreset {
  id: string;
  label: string;
  /** One line on what this design is for — shown under the gallery card. */
  description?: string;
  colors: ThemeColors;
  fontPair?: FontPair;
  radius?: ThemeRadius;
  headerStyle?: HeaderStyle;
}

/** Typography + shape each palette was designed against, kept beside the
 *  colours so the literal palette blocks below stay readable. */
const PRESET_STYLE: Record<string, Omit<ThemePreset, "id" | "label" | "colors">> = {
  "slate-indigo": { fontPair: "modern", radius: "soft", headerStyle: "dark", description: "Clean developer-product default." },
  "stone-mint": { fontPair: "editorial", radius: "soft", headerStyle: "light", description: "Warm, calm, editorial." },
  "mint-ink": { fontPair: "minimal", radius: "sharp", headerStyle: "dark", description: "Crisp and understated." },
  "graphite-gold": { fontPair: "elegant", radius: "sharp", headerStyle: "dark", description: "Restrained luxury." },
  "navy-gold": { fontPair: "elegant", radius: "soft", headerStyle: "dark", description: "Trust and heritage — law, finance." },
  "forest-copper": { fontPair: "editorial", radius: "round", headerStyle: "dark", description: "Natural and grounded." },
  "forest-lux": { fontPair: "lux", radius: "soft", headerStyle: "dark", description: "Deep forest on warm paper, serif headings (the KingsPro lux design)." },
  "charcoal-red": { fontPair: "bold", radius: "sharp", headerStyle: "dark", description: "Loud and confident." },
  "slate-sky": { fontPair: "modern", radius: "round", headerStyle: "light", description: "Friendly and open — SaaS." },
  "midnight-mint": { fontPair: "bold", radius: "soft", headerStyle: "dark", description: "Fully dark, mint accent." },
  "espresso-cream": { fontPair: "elegant", radius: "round", headerStyle: "light", description: "Soft and appetising." },
  "paper-ink": { fontPair: "editorial", radius: "sharp", headerStyle: "light", description: "Long-form reading — blogs, essays." },
  "studio-noir": { fontPair: "bold", radius: "sharp", headerStyle: "dark", description: "Dark portfolio; let the work glow." },
  "clinic-blue": { fontPair: "minimal", radius: "soft", headerStyle: "light", description: "Calm and clinical — health, services." },
  "terracotta": { fontPair: "editorial", radius: "round", headerStyle: "dark", description: "Warm hospitality — food, travel." },
};

const PALETTES: { id: string; label: string; colors: ThemeColors }[] = [
  { id: "slate-indigo", label: "Slate & Indigo", colors: DEFAULT_THEME.colors },
  {
    id: "stone-mint",
    label: "Stone & Mint",
    colors: {
      brand: "#3a3632", brandDark: "#282521", brandSoft: "#eae6df",
      accent: "#08b892", accentDark: "#067a63", accentSoft: "#dff6ef", accentInk: "#02372c",
      bg: "#ffffff", surface: "#ffffff",
      sand: "#f4f2eb", cream: "#faf9f4", ink: "#3a3632", inkSoft: "#7a736b",
      line: "#e6e1d8", lineDark: "#4a453f",
    },
  },
  {
    id: "mint-ink",
    label: "Mint & Ink",
    colors: {
      brand: "#14181a", brandDark: "#0b0e0f", brandSoft: "#ececea",
      accent: "#00b894", accentDark: "#007a5e", accentSoft: "#e3f9f1", accentInk: "#00372c",
      bg: "#ffffff", surface: "#ffffff",
      sand: "#f6f6f4", cream: "#fbfbfa", ink: "#14181a", inkSoft: "#676d6a",
      line: "#e4e3e0", lineDark: "#262b2c",
    },
  },
  {
    id: "graphite-gold",
    label: "Graphite & Gold",
    colors: {
      brand: "#111820", brandDark: "#0f1419", brandSoft: "#eceae4",
      accent: "#c9942e", accentDark: "#8c6218", accentSoft: "#f5e8cf", accentInk: "#3c2c0e",
      bg: "#ffffff", surface: "#ffffff",
      sand: "#f7f5f0", cream: "#fcfbf8", ink: "#0f1419", inkSoft: "#66717d",
      line: "#e7e2d8", lineDark: "#2a3440",
    },
  },
  {
    id: "navy-gold",
    label: "Navy & Gold",
    colors: {
      brand: "#16324f", brandDark: "#0e2438", brandSoft: "#e9eef4",
      accent: "#e0a52e", accentDark: "#c2861a", accentSoft: "#fbeecd", accentInk: "#43320e",
      bg: "#ffffff", surface: "#ffffff",
      sand: "#f6f4f0", cream: "#fbfaf8", ink: "#17222e", inkSoft: "#5a6571",
      line: "#e6e2db", lineDark: "#24405c",
    },
  },
  {
    id: "forest-copper",
    label: "Forest & Copper",
    colors: {
      brand: "#1e4034", brandDark: "#122b22", brandSoft: "#e8f0ec",
      accent: "#a56736", accentDark: "#a5602a", accentSoft: "#f7e8da",
      bg: "#ffffff", surface: "#ffffff",
      sand: "#f4f3ee", cream: "#fbfaf6", ink: "#1b2620", inkSoft: "#5b6a61",
      line: "#e3e2d8", lineDark: "#2e5245",
    },
  },
  {
    id: "charcoal-red",
    label: "Charcoal & Red",
    colors: {
      brand: "#26282c", brandDark: "#17181b", brandSoft: "#ebecee",
      accent: "#d24444", accentDark: "#b32f2f", accentSoft: "#fbe3e3",
      bg: "#ffffff", surface: "#ffffff",
      sand: "#f5f4f3", cream: "#fbfafa", ink: "#1d1f23", inkSoft: "#5f6368",
      line: "#e5e3e1", lineDark: "#3a3d43",
    },
  },
  {
    id: "slate-sky",
    label: "Slate & Sky",
    colors: {
      brand: "#1e293b", brandDark: "#111a2b", brandSoft: "#e8edf5",
      accent: "#267ea6", accentDark: "#1f7aa8", accentSoft: "#dcf0f9",
      bg: "#ffffff", surface: "#ffffff",
      sand: "#f3f5f7", cream: "#fafbfc", ink: "#182030", inkSoft: "#5a6472",
      line: "#e2e5e9", lineDark: "#2c3c55",
    },
  },
  {
    // The only DARK preset — proves the theme layer owns surfaces: page/cards
    // go dark, headings go light, and the light accent carries dark text.
    id: "midnight-mint",
    label: "Midnight & Mint (dark)",
    colors: {
      brand: "#12171f", brandDark: "#0a0c10", brandSoft: "#1e252f",
      accent: "#4ff0b5", accentDark: "#2fd39a", accentSoft: "#0f2a22", accentInk: "#062b20",
      heading: "#f2f5f8",
      bg: "#0a0c10", surface: "#12171f",
      sand: "#0e1218", cream: "#12171f", ink: "#f2f5f8", inkSoft: "#8794a1",
      line: "#1e252f", lineDark: "#2a3340",
    },
  },
  {
    id: "espresso-cream",
    label: "Espresso & Cream",
    colors: {
      brand: "#3d2f27", brandDark: "#291f19", brandSoft: "#f0eae5",
      accent: "#d9a441", accentDark: "#b58328", accentSoft: "#f9eed6", accentInk: "#413114",
      bg: "#ffffff", surface: "#ffffff",
      sand: "#f6f2ec", cream: "#fcfaf6", ink: "#28211c", inkSoft: "#6b5f55",
      line: "#e8e1d7", lineDark: "#544236",
    },
  },
  {
    id: "paper-ink",
    label: "Paper & Ink",
    colors: {
      brand: "#1a1a1a", brandDark: "#0d0d0d", brandSoft: "#ededea",
      accent: "#b23a2f", accentDark: "#8c2b22", accentSoft: "#f6e5e2", accentInk: "#ffffff",
      heading: "#121212",
      bg: "#fbfaf7", surface: "#ffffff",
      sand: "#f2efe9", cream: "#fbfaf7", ink: "#232323", inkSoft: "#6b6b6b",
      line: "#e2ded5", lineDark: "#2e2e2e",
    },
  },
  {
    id: "studio-noir",
    label: "Studio Noir (dark)",
    colors: {
      brand: "#17171a", brandDark: "#0d0d0f", brandSoft: "#26262b",
      accent: "#e8c46a", accentDark: "#c9a44e", accentSoft: "#2a2418", accentInk: "#1a1508",
      heading: "#f5f4f2",
      bg: "#0d0d0f", surface: "#17171a",
      sand: "#121214", cream: "#17171a", ink: "#eceae7", inkSoft: "#9a978f",
      line: "#26262b", lineDark: "#33333a",
    },
  },
  {
    id: "clinic-blue",
    label: "Clinic Blue",
    colors: {
      brand: "#12457a", brandDark: "#0d3157", brandSoft: "#e3edf7",
      accent: "#297cb5", accentDark: "#1f6ea6", accentSoft: "#e0f0fb", accentInk: "#ffffff",
      heading: "#12457a",
      bg: "#ffffff", surface: "#ffffff",
      sand: "#f2f7fb", cream: "#fafcfe", ink: "#1c2b3a", inkSoft: "#5d6b7a",
      line: "#dde6ee", lineDark: "#1d3a56",
    },
  },
  {
    id: "terracotta",
    label: "Terracotta",
    colors: {
      brand: "#6b3a2a", brandDark: "#4a2619", brandSoft: "#f2e4dc",
      accent: "#b06135", accentDark: "#a9542a", accentSoft: "#fbe9dc", accentInk: "#ffffff",
      heading: "#4a2619",
      bg: "#fdf8f4", surface: "#ffffff",
      sand: "#f7ede5", cream: "#fdf8f4", ink: "#33231c", inkSoft: "#7a6459",
      line: "#ead9cd", lineDark: "#5c3626",
    },
  },
  // 4.1.2: the KingsPro cabinetry ("lux") palette, as on the original sites.
  {
    id: "forest-lux",
    label: "Forest Lux",
    colors: {
      brand: "#171917", brandDark: "#101210", brandSoft: "#ebece8",
      accent: "#006039", accentDark: "#00402a", accentSoft: "#e3efe8", accentInk: "#ffffff",
      bg: "#f7f6f2", surface: "#ffffff", heading: "#171917",
      sand: "#efede6", cream: "#f7f6f2", ink: "#171917", inkSoft: "#686d67",
      line: "#dedbd3", lineDark: "#33372f",
    },
  }
];

/** The gallery: each palette married to the typography and shape it was
 *  designed with, so picking one changes the whole design, not just colours. */
export const THEME_PRESETS: ThemePreset[] = PALETTES.map((p) => ({ ...p, ...PRESET_STYLE[p.id] }));

/** Turn a gallery entry into a complete, saveable theme. Anything the preset
 *  doesn't specify is kept from the theme you already have. */
export function presetToTheme(preset: ThemePreset, current: ThemeSettings): ThemeSettings {
  return {
    ...current,
    preset: preset.id,
    colors: { ...preset.colors },
    fontPair: preset.fontPair ?? current.fontPair,
    radius: preset.radius ?? current.radius,
    headerStyle: preset.headerStyle ?? current.headerStyle,
  };
}

/**
 * Only these shapes may reach a stylesheet: #hex, a bare colour keyword, or an
 * rgb()/hsl() function. themeCss output is also injected into a `<style>` inside
 * a Custom-HTML page's iframe, so an unvalidated value (from an imported theme
 * file, say) could otherwise close the tag and inject markup. Anything that
 * doesn't match is replaced by the caller's fallback.
 */
const SAFE_COLOR = /^(#[0-9a-fA-F]{3,8}|[a-zA-Z]{3,20}|(rgb|rgba|hsl|hsla)\([0-9a-zA-Z.,%/\s+-]{1,60}\))$/;

export function safeColor(value: unknown, fallback: string): string {
  const v = typeof value === "string" ? value.trim() : "";
  return v && SAFE_COLOR.test(v) ? v : fallback;
}

const FONT_FAMILY = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$/;
const FONT_URL = /^(\/api\/media\/[\w.-]+\.(woff2?|ttf|otf)|https:\/\/[^\s"'()<>\\]+\.(woff2?|ttf|otf))$/;
const FONT_FORMAT: Record<string, string> = { woff2: "woff2", woff: "woff", ttf: "truetype", otf: "opentype" };
/** An uploaded font that can go into CSS as written (safe family name and URL), or undefined. */
export function safeThemeFont(f: unknown): ThemeFont | undefined {
  if (!f || typeof f !== "object") return undefined;
  const { family, url } = f as Record<string, unknown>;
  return typeof family === "string" && typeof url === "string" && FONT_FAMILY.test(family.trim()) && FONT_URL.test(url) ? { family: family.trim(), url } : undefined;
}
/** Persian and Arabic letters use Vazirmatn (bundled, loaded only when such letters appear), whatever the theme. */
const ARABIC_SCRIPT = '"Vazirmatn"';

/** The 3.8 theme tokens as CSS (only what differs from the built-in look). */
export function themeTokensCss(tokens: ThemeTokens | undefined): string {
  const t = tokens ?? {};
  const out: string[] = [];
  if (t.container === "narrow") out.push(".container-page{max-width:66rem}");
  if (t.container === "wide") out.push(".container-page{max-width:88rem}");
  if (t.shadow === "none") out.push(".card{box-shadow:none}");
  if (t.shadow === "strong") out.push(".card{box-shadow:0 24px 60px -20px rgba(15,20,25,.38)}");
  if (t.buttonCase === "normal") out.push(".btn-primary,.btn-dark,.btn-secondary,.btn-ghost-light{text-transform:none;letter-spacing:normal;font-size:.9rem;font-weight:700}");
  if (t.headingWeight && ["500", "600", "700", "800"].includes(t.headingWeight)) out.push(`h1,h2,h3,.section-title{font-weight:${t.headingWeight}}`);
  if (t.baseSize && ["15", "16", "17", "18"].includes(t.baseSize)) out.push(`html{font-size:${Number(t.baseSize) / 16 * 100}%}`);
  return out.join("");
}

/** CSS `:root` override string for a theme — injected by the layout. */
export function themeCss(t: ThemeSettings): string {
  const d = DEFAULT_THEME.colors;
  const f = FONT_PAIRS[t.fontPair] ?? FONT_PAIRS.modern;
  const r = RADII[t.radius] ?? RADII.soft;
  // Every value is sanitised, and the newer tokens (bg/surface/heading/
  // accentInk) fall back to what they used to be hardcoded as — so a theme
  // saved before they existed still renders exactly as it did (light page,
  // white surfaces, brand headings).
  const raw = t.colors ?? d;
  const c = {
    brand: safeColor(raw.brand, d.brand),
    brandDark: safeColor(raw.brandDark, d.brandDark),
    brandSoft: safeColor(raw.brandSoft, d.brandSoft),
    accent: safeColor(raw.accent, d.accent),
    accentDark: safeColor(raw.accentDark, d.accentDark),
    accentSoft: safeColor(raw.accentSoft, d.accentSoft),
    sand: safeColor(raw.sand, d.sand),
    cream: safeColor(raw.cream, d.cream),
    ink: safeColor(raw.ink, d.ink),
    inkSoft: safeColor(raw.inkSoft, d.inkSoft),
    line: safeColor(raw.line, d.line),
    lineDark: safeColor(raw.lineDark, d.lineDark),
  };
  const bg = safeColor(raw.bg, "#ffffff");
  const surface = safeColor(raw.surface, "#ffffff");
  const heading = safeColor(raw.heading, c.brand);
  const accentInk = safeColor(raw.accentInk, "#ffffff");
  // 3.8: uploaded fonts replace the pair's, and Persian/Arabic letters always use Vazirmatn.
  const df = safeThemeFont(t.customFonts?.display), bf = safeThemeFont(t.customFonts?.body);
  const face = (x: ThemeFont) => `@font-face{font-family:"${x.family}";src:url("${x.url}") format("${FONT_FORMAT[x.url.split(".").pop()!.toLowerCase()]}");font-display:swap;font-weight:100 900}`;
  const faces = [df, bf].filter((x, i, a): x is ThemeFont => !!x && a.findIndex((y) => y?.url === x.url) === i).map(face).join("");
  const display = `${ARABIC_SCRIPT},${df ? `"${df.family}",` : ""}${f.display}`;
  const body = `${ARABIC_SCRIPT},${bf ? `"${bf.family}",` : ""}${f.body}`;
  // :root:root — higher specificity than Tailwind's @theme `:root` fallback so
  // the live CMS theme always wins regardless of stylesheet load order.
  return `${faces}:root:root{--color-brand:${c.brand};--color-brand-dark:${c.brandDark};--color-brand-soft:${c.brandSoft};--color-accent:${c.accent};--color-accent-dark:${c.accentDark};--color-accent-soft:${c.accentSoft};--color-accent-ink:${accentInk};--color-heading:${heading};--color-bg:${bg};--color-surface:${surface};--color-sand:${c.sand};--color-cream:${c.cream};--color-ink:${c.ink};--color-ink-soft:${c.inkSoft};--color-line:${c.line};--color-line-dark:${c.lineDark};--font-display:${display};--font-sans:${body};--ui-radius:${r.btn};--ui-radius-lg:${r.card}}${themeTokensCss(t.tokens)}`;
}
