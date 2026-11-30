import { randomUUID } from "node:crypto";
import type { Block, BlockType, Localized, NavItem, Page, ThemeSettings } from "@/lib/cms-types";
import type { SiteTemplate } from "@/lib/template-store";

/* Three light, modern starter sites. Each is a complete template (theme, menu, pages) built only from standard
   blocks, so everything stays editable. {brand} is replaced with the site name when applied. */

const uid = () => randomUUID().slice(0, 8);
const L = (en: string): Localized => ({ en, fr: en });
const b = (type: BlockType, data: Record<string, unknown>): Block => ({ id: uid(), type, data });
const nav = (items: [string, string][]): NavItem[] => items.map(([href, label]) => ({ id: uid(), href, label: L(label) }));
const page = (slug: string, title: string, description: string, blocks: Block[]): Page => ({ id: uid(), slug, status: "draft", title: L(title), description: L(description), blocks, updatedAt: new Date().toISOString() });
const hero = (eyebrow: string, title: string, subtitle: string, primary: [string, string], secondary: [string, string] = ["", ""]) =>
  b("hero", { image: "", stars: false, eyebrow: L(eyebrow), title: L(title), subtitle: L(subtitle), primaryLabel: L(primary[0]), primaryHref: primary[1], secondaryLabel: L(secondary[0]), secondaryHref: secondary[1] });
const cards = (title: string, subtitle: string, items: [string, string, string][]) => b("cards", { title: L(title), subtitle: L(subtitle), items: items.map(([icon, t, text]) => ({ icon, title: L(t), text: L(text) })) });
const cta = (title: string, subtitle: string, label: string, href: string) => b("cta", { eyebrow: L(""), title: L(title), subtitle: L(subtitle), buttonLabel: L(label), buttonHref: href, image: "", showContact: true });
const contact = (title: string) => [b("hero", { image: "", stars: false, eyebrow: L("Contact"), title: L(title), subtitle: L("Send a message and we reply within one business day."), primaryLabel: L(""), primaryHref: "", secondaryLabel: L(""), secondaryHref: "" }), b("contactForm", { title: L("Send us a message"), subtitle: L("") })];

export const STARTERS = [
  { id: "studio", name: "Studio", description: "Clean and confident, for services and professionals: consultants, clinics, agencies, trades.", accent: "#0ea5e9", hero: "bright modern office interior with natural light, minimal, professional, photorealistic, wide angle" },
  { id: "atelier", name: "Atelier", description: "Dark, editorial and image-led, for portfolios, creatives, studios and premium brands.", accent: "#e8c46a", hero: "moody minimalist design studio with warm light, editorial photography, wide angle" },
  { id: "local", name: "Local", description: "Warm and welcoming, for shops, cafés, restaurants, salons and local businesses.", accent: "#c2410c", hero: "inviting cozy local cafe interior with warm light and plants, photorealistic, wide angle" },
] as const;
export const STARTER_PENDING = "starter-pending.json";
export type StarterId = (typeof STARTERS)[number]["id"];

const THEMES: Record<StarterId, ThemeSettings> = {
  "studio": {
    "preset": "slate-sky",
    "colors": {
      "brand": "#1e293b",
      "brandDark": "#111a2b",
      "brandSoft": "#e8edf5",
      "accent": "#267ea6",
      "accentDark": "#1f7aa8",
      "accentSoft": "#dcf0f9",
      "bg": "#ffffff",
      "surface": "#ffffff",
      "sand": "#f3f5f7",
      "cream": "#fafbfc",
      "ink": "#182030",
      "inkSoft": "#5a6472",
      "line": "#e2e5e9",
      "lineDark": "#2c3c55"
    },
    "fontPair": "modern",
    "radius": "soft",
    "headerStyle": "light"
  },
  "atelier": {
    "preset": "studio-noir",
    "colors": {
      "brand": "#17171a",
      "brandDark": "#0d0d0f",
      "brandSoft": "#26262b",
      "accent": "#e8c46a",
      "accentDark": "#c9a44e",
      "accentSoft": "#2a2418",
      "accentInk": "#1a1508",
      "heading": "#f5f4f2",
      "bg": "#0d0d0f",
      "surface": "#17171a",
      "sand": "#121214",
      "cream": "#17171a",
      "ink": "#eceae7",
      "inkSoft": "#9a978f",
      "line": "#26262b",
      "lineDark": "#33333a"
    },
    "fontPair": "editorial",
    "radius": "sharp",
    "headerStyle": "dark"
  },
  "local": {
    "preset": "terracotta",
    "colors": {
      "brand": "#6b3a2a",
      "brandDark": "#4a2619",
      "brandSoft": "#f2e4dc",
      "accent": "#b06135",
      "accentDark": "#a9542a",
      "accentSoft": "#fbe9dc",
      "accentInk": "#ffffff",
      "heading": "#4a2619",
      "bg": "#fdf8f4",
      "surface": "#ffffff",
      "sand": "#f7ede5",
      "cream": "#fdf8f4",
      "ink": "#33231c",
      "inkSoft": "#7a6459",
      "line": "#ead9cd",
      "lineDark": "#5c3626"
    },
    "fontPair": "elegant",
    "radius": "round",
    "headerStyle": "dark"
  }
} as Record<StarterId, ThemeSettings>;

function pages(id: StarterId): { nav: NavItem[]; pages: Page[] } {
  if (id === "studio") return {
    nav: nav([["", "Home"], ["services", "Services"], ["about", "About"], ["contact", "Contact"]]),
    pages: [
      page("", "{brand}", "{brand}: expert help, clear results.", [
        hero("{brand}", "Expert help. Clear results.", "We help you move faster with less risk: a focused team, a simple process and work you can measure.", ["Book a consultation", "/contact"], ["Our services", "/services"]),
        b("stats", { raised: true, items: [{ value: "12+", label: L("Years of experience") }, { value: "300+", label: L("Projects delivered") }, { value: "4.9/5", label: L("Client rating") }, { value: "24h", label: L("Reply time") }] }),
        cards("What we do", "Three ways we can help, from first idea to finished result.", [["award", "Strategy", "A clear plan in two weeks: goals, priorities and the fastest route there."], ["tools", "Delivery", "Hands-on work by senior people, with weekly progress you can see."], ["shield", "Support", "We stay with you after launch: improvements, training and quick answers."]]),
        b("steps", { title: L("How it works"), subtitle: L(""), items: [{ step: "01", title: L("Talk"), text: L("A free 30-minute call to understand what you need.") }, { step: "02", title: L("Plan"), text: L("A fixed proposal with scope, timeline and price.") }, { step: "03", title: L("Deliver"), text: L("Regular check-ins and a result you sign off on.") }] }),
        b("testimonials", { items: [{ quote: L("Clear, fast and genuinely helpful. They did exactly what they said they would."), author: "A happy client", rating: 5 }, { quote: L("The best decision we made this year."), author: "Another client", rating: 5 }] }),
        cta("Ready to start?", "Tell us what you need; we reply within one business day.", "Get in touch", "/contact"),
      ]),
      page("services", "Services", "Services offered by {brand}.", [hero("Services", "Everything you need, under one roof", "Pick one service or combine them; every engagement starts with a free call.", ["Book a call", "/contact"]), cards("Services", "", [["award", "Consulting", "Advice and planning for a clear next step."], ["tools", "Implementation", "We do the work, start to finish."], ["clock", "Ongoing care", "Monthly support at a fixed price."], ["check", "Audits", "A fast, honest review with a prioritised to-do list."]]), b("faq", { title: L("Questions"), items: [{ q: L("How much does it cost?"), a: L("Every project gets a fixed quote after the first call.") }, { q: L("How fast can you start?"), a: L("Usually within one to two weeks.") }] })]),
      page("about", "About", "About {brand}.", [hero("About", "People first, results always", "A small, senior team that cares about doing excellent work for people we like.", ["Work with us", "/contact"]), b("richtext", { html: L("<h2>Our story</h2><p>Write a few lines about how {brand} started, what you believe in and who you love working with.</p>") })]),
      page("contact", "Contact", "Contact {brand}.", contact("Let's talk")),
    ],
  };
  if (id === "atelier") return {
    nav: nav([["", "Home"], ["work", "Work"], ["studio", "Studio"], ["contact", "Contact"]]),
    pages: [
      page("", "{brand}", "{brand}: design and craft.", [
        hero("{brand}", "Considered work. Lasting impression.", "An independent studio for brands that care about detail.", ["See the work", "/work"], ["Start a project", "/contact"]),
        b("gallery", { title: L("Selected work"), images: [] }),
        cards("Disciplines", "", [["star", "Identity", "Names, marks and systems that feel inevitable."], ["edit", "Digital", "Websites and products, designed and built."], ["award", "Art direction", "Photography, campaigns and editorial."]]),
        b("testimonials", { items: [{ quote: L("They understood us better than we did."), author: "Founder, client studio", rating: 5 }] }),
        cta("Have a project in mind?", "We take on a few new projects each season.", "Start a conversation", "/contact"),
      ]),
      page("work", "Work", "Selected work by {brand}.", [hero("Work", "Selected projects", "A few recent pieces. Ask for the full portfolio.", ["Get in touch", "/contact"]), b("gallery", { title: L(""), images: [] })]),
      page("studio", "Studio", "About {brand}.", [hero("Studio", "Small by design", "A tight team, direct access, no hand-offs.", ["Work with us", "/contact"]), b("richtext", { html: L("<h2>Approach</h2><p>Describe how {brand} works: the process, the people and the standards you hold yourself to.</p>") })]),
      page("contact", "Contact", "Contact {brand}.", contact("Start a project")),
    ],
  };
  return {
    nav: nav([["", "Home"], ["menu", "Menu & prices"], ["visit", "Visit"], ["contact", "Contact"]]),
    pages: [
      page("", "{brand}", "{brand}: your neighbourhood favourite.", [
        hero("{brand}", "Your new neighbourhood favourite", "Friendly people, quality you can taste and see, and a place you'll want to come back to.", ["Book now", "/contact"], ["See prices", "/menu"]),
        cards("Why people love us", "", [["star", "Quality first", "Carefully chosen products and skilled hands."], ["clock", "Easy to visit", "Open six days a week, walk-ins welcome."], ["home", "Local & friendly", "Family-run and proud of our community."]]),
        b("testimonials", { items: [{ quote: L("Lovely place and wonderful people. My new favourite."), author: "Local guest", rating: 5 }, { quote: L("Always a great experience."), author: "Regular", rating: 5 }] }),
        cta("Come and see us", "Book online in a minute, or just drop by.", "Book a visit", "/contact"),
      ]),
      page("menu", "Menu & prices", "Menu and prices at {brand}.", [hero("Menu & prices", "Simple, honest pricing", "Our most popular options. Ask us about anything not listed.", ["Book now", "/contact"]), b("cards", { title: L(""), subtitle: L(""), items: [{ icon: "star", title: L("Signature · $25"), text: L("Our most-loved option.") }, { icon: "check", title: L("Classic · $18"), text: L("A timeless favourite.") }, { icon: "award", title: L("Premium · $40"), text: L("The full experience.") }] })]),
      page("visit", "Visit", "Hours and location of {brand}.", [hero("Visit", "Find us", "Opening hours, address and parking.", ["Get directions", "/contact"]), b("richtext", { html: L("<h2>Hours</h2><p>Mon–Fri 9:00–18:00 · Sat 10:00–16:00 · Sun closed</p><h2>Address</h2><p>Add your address in Site info.</p>") })]),
      page("contact", "Contact", "Contact {brand}.", contact("Book or ask a question")),
    ],
  };
}

/** The complete template, with {brand} replaced by the site name. */
export function starterTemplate(id: StarterId, brand: string): SiteTemplate {
  const name = brand.trim() || "Your business";
  const { nav: menu, pages: list } = pages(id);
  const fill = <T,>(v: T): T => JSON.parse(JSON.stringify(v).replaceAll("{brand}", name.replace(/["\\]/g, "")));
  return { edgepressTemplate: 1, name: STARTERS.find((s) => s.id === id)!.name, createdAt: new Date().toISOString(), theme: THEMES[id], nav: fill(menu), settings: { brandName: name }, pages: fill(list) };
}
