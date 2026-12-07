import type { Block, BlockType, Localized, NavItem, ThemeColors, ThemeSettings } from "@/lib/cms-types";
import type { Chrome } from "@/lib/design-draft-types";

/**
 * 4.0 built-in site templates: complete small-business sites (design, header and footer, menu and 4–6 pages of
 * real, editable blocks) for eight kinds of business. Installing one drafts its design and adds its pages as
 * drafts; nothing goes live until the owner publishes (see /api/admin/site-templates).
 *
 * Copy is written to be replaced: reviews and team members are clear placeholders (a site must never show
 * invented reviews or people), prices and hours are examples. Pictures are abstract artwork in the template's
 * colours (public/site-templates, made by scripts/gen-template-art.mjs); each picture has a prompt for a generated
 * photo instead. "{brand}" becomes the site's name.
 */
export type SiteTemplateId = "salon" | "bistro" | "clinic" | "builder" | "portfolio" | "counsel" | "pulse" | "gather";
export type TemplatePage = { slug: string; title: string; description: string; blocks: Block[] };
export interface SiteTemplateDef {
  id: SiteTemplateId;
  name: string;
  /** Who it is for (shown on its card). */
  category: string;
  description: string;
  /** What kind of business it is written for (used when the AI fills it with the owner's business). */
  business: string;
  theme: ThemeSettings;
  chrome: Chrome;
  nav: { href: string; label: string }[];
  pages: () => TemplatePage[];
}

let n = 0;
const uid = () => `t${(++n).toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const L = (en: string): Localized => ({ en, fr: en });
const b = (type: BlockType, data: Record<string, unknown>): Block => ({ id: uid(), type, data });
const art = (id: SiteTemplateId, name: string) => `/site-templates/${id}/${name}.svg`;

// Block helpers: one line per section in the templates below.
const hero = (img: string, eyebrow: string, title: string, subtitle: string, primary: [string, string] = ["", ""], secondary: [string, string] = ["", ""]) =>
  b("hero", { image: img, video: "", stars: false, eyebrow: L(eyebrow), title: L(title), subtitle: L(subtitle), primaryLabel: L(primary[0]), primaryHref: primary[1], secondaryLabel: L(secondary[0]), secondaryHref: secondary[1] });
/** A shorter hero without buttons: the top of an inner page (under a header that sits over the first section). */
const pageHero = (id: SiteTemplateId, eyebrow: string, title: string, subtitle: string) => hero(art(id, "hero"), eyebrow, title, subtitle);
const header = (eyebrow: string, title: string, subtitle = "", align: "center" | "left" = "center") => b("header", { eyebrow: L(eyebrow), title: L(title), subtitle: L(subtitle), align });
const cards = (title: string, subtitle: string, items: [string, string, string][]) => b("cards", { title: L(title), subtitle: L(subtitle), items: items.map(([icon, t, text]) => ({ icon, title: L(t), text: L(text) })) });
const icons = (title: string, columns: "1" | "2" | "3", items: [string, string, string][]) => b("iconList", { title: L(title), columns, items: items.map(([icon, t, text]) => ({ icon, title: L(t), text: L(text) })) });
const steps = (title: string, subtitle: string, items: [string, string][]) => b("steps", { title: L(title), subtitle: L(subtitle), items: items.map(([t, text], i) => ({ step: String(i + 1).padStart(2, "0"), title: L(t), text: L(text) })) });
const stats = (items: [string, string][], raised = false) => b("stats", { raised, items: items.map(([value, label]) => ({ value, label: L(label) })) });
const imageText = (img: string, eyebrow: string, title: string, body: string, bullets: string[] = [], link: [string, string] = ["", ""], flip = false) =>
  b("imageText", { image: img, eyebrow: L(eyebrow), title: L(title), body: L(body), bullets: bullets.map((t) => ({ text: L(t) })), linkLabel: L(link[0]), linkHref: link[1], flip });
const gallery = (id: SiteTemplateId, title: string, subtitle: string, items: [string, string][]) =>
  b("gallery", { title: L(title), subtitle: L(subtitle), items: items.map(([t, caption], i) => ({ image: art(id, `art${(i % 6) + 1}`), title: L(t), caption: L(caption), href: "" })) });
const pricing = (title: string, subtitle: string, plans: { name: string; price: string; period?: string; description?: string; features: string[]; button?: [string, string]; highlight?: boolean }[]) =>
  b("pricing", { title: L(title), subtitle: L(subtitle), plans: plans.map((p) => ({ name: L(p.name), price: L(p.price), period: L(p.period ?? ""), description: L(p.description ?? ""), features: L(p.features.join("\n")), buttonLabel: L(p.button?.[0] ?? ""), buttonHref: p.button?.[1] ?? "", highlight: !!p.highlight })) });
/** People are placeholders the owner replaces: a site never shows invented staff. */
const team = (id: SiteTemplateId, title: string, subtitle: string, roles: [string, string][]) =>
  b("team", { title: L(title), subtitle: L(subtitle), members: roles.map(([role, bio], i) => ({ image: art(id, `person${(i % 4) + 1}`), name: L("Team member"), role: L(role), bio: L(bio), href: "" })) });
/** Reviews are placeholders: only real reviews may replace them (and only real ones may carry review markup). */
const reviews = (title: string, count = 2) =>
  b("testimonials", { title: L(title), subtitle: L(""), showSchema: false, items: Array.from({ length: count }, () => ({ quote: L("Add a real review here: what a client said about their visit, in their own words."), author: "Client name", role: L("Client"), rating: "5" })) });
const faq = (title: string, items: [string, string][]) => b("faq", { title: L(title), items: items.map(([q, a]) => ({ q: L(q), a: L(a) })) });
const cta = (eyebrow: string, title: string, subtitle: string, button: [string, string], img = "", showContact = false) =>
  b("cta", { eyebrow: L(eyebrow), title: L(title), subtitle: L(subtitle), buttonLabel: L(button[0]), buttonHref: button[1], image: img, showContact });
const booking = (title: string, subtitle: string) => b("booking", { title: L(title), subtitle: L(subtitle) });
/** "short": name, phone, email and message; "full" adds city, budget, timeline and the best times to call. */
const contactForm = (title: string, subtitle: string, fields: "short" | "full" = "short") => b("contactForm", { title: L(title), subtitle: L(subtitle), fields });
const map = (title: string) => b("map", { title: L(title), address: "", zoom: "15", height: "m" });
const tabs = (title: string, items: [string, string][]) => b("tabs", { title: L(title), items: items.map(([label, html]) => ({ label: L(label), content: L(html) })) });
const text = (html: string) => b("richtext", { html: L(html) });
const menuList = (rows: [string, string, string][]) => `<ul>${rows.map(([dish, note, price]) => `<li><strong>${dish}</strong> · ${price}<br><span>${note}</span></li>`).join("")}</ul>`;

function theme(preset: string, colors: ThemeColors, fontPair: ThemeSettings["fontPair"], radius: ThemeSettings["radius"], headerStyle: ThemeSettings["headerStyle"]): ThemeSettings {
  // Tokens and uploaded fonts are reset so the template looks as designed (the site's custom CSS and code are kept).
  return { preset, colors, fontPair, radius, headerStyle, tokens: {}, customFonts: {} } as ThemeSettings;
}
const footerCols = (cols: [string, [string, string][]][]): Chrome["footerColumns"] => cols.map(([title, links]) => ({ title: L(title), links: links.map(([label, href]) => ({ label: L(label), href })) }));

export const SITE_TEMPLATES: SiteTemplateDef[] = [
  // ── Salon / beauty ─────────────────────────────────────
  {
    id: "salon", name: "Petal", category: "Salon & beauty", business: "nail and beauty salon",
    description: "Soft and elegant, with services and prices, online booking, the team and a gallery.",
    theme: theme("template-petal", { brand: "#3b2a2f", brandDark: "#2a1d21", brandSoft: "#f3e6e3", accent: "#9f665b", accentDark: "#84524a", accentSoft: "#f6e7e3", accentInk: "#ffffff", heading: "#3b2a2f", bg: "#fffaf8", surface: "#ffffff", sand: "#f7efec", cream: "#fdf8f6", ink: "#2e2326", inkSoft: "#6f6064", line: "#eedfdb", lineDark: "#4b3a3f" }, "elegant", "round", "light"),
    chrome: { headerLayout: "centered", headerMode: "solid", headerCta: { label: L("Book now"), href: "/book" }, footerStyle: "light", topBar: { enabled: true, text: L("Open Tuesday to Sunday · Walk-ins welcome"), contact: true, social: true },
      footerColumns: footerCols([["Visit", [["Book an appointment", "/book"], ["Services & prices", "/services"], ["Contact", "/contact"]]], ["Studio", [["About us", "/about"], ["Gallery", "/gallery"]]]]) },
    nav: [{ href: "", label: "Home" }, { href: "services", label: "Services" }, { href: "gallery", label: "Gallery" }, { href: "about", label: "About" }, { href: "book", label: "Book" }],
    pages: () => [
      { slug: "", title: "{brand}", description: "{brand}: nails, lashes and brows, done beautifully. Book online in a minute.", blocks: [
        hero(art("salon", "hero"), "Nail & beauty studio", "Beautiful nails, a calm hour for you", "Manicures, pedicures, gel and nail art by careful hands, in a quiet, spotless studio.", ["Book an appointment", "/book"], ["Services & prices", "/services"]),
        icons("Why clients come back", "3", [["star", "Careful, detailed work", "Neat cuticles, even shapes and a finish that lasts."], ["shield", "Hygiene first", "Sterilised tools and single-use files for every client."], ["clock", "Easy to book", "Choose your service and time online, day or night."]]),
        cards("Our services", "A few favourites. See everything on the prices page.", [["star", "Manicure", "Shaping, cuticle care, massage and polish."], ["award", "Gel & builder gel", "Strong, glossy nails that last two to three weeks."], ["leaf", "Pedicure", "A relaxing soak, care and polish for tired feet."]]),
        gallery("salon", "Recent work", "A look at what leaves our studio.", [["Soft French", ""], ["Rose chrome", ""], ["Minimal art", ""]]),
        reviews("What clients say"),
        cta("Ready when you are", "Treat yourself this week", "Pick a service and a time that suits you: it takes a minute.", ["Book now", "/book"], "", true),
      ] },
      { slug: "services", title: "Services & prices", description: "Services and prices at {brand}.", blocks: [
        header("Services & prices", "Simple, honest prices", "Prices are a guide: your nail technician confirms before starting."),
        pricing("Hands", "", [
          { name: "Classic manicure", price: "$35", period: "45 min", features: ["Shape and cuticle care", "Hand massage", "Regular polish"], button: ["Book", "/book"] },
          { name: "Gel manicure", price: "$50", period: "60 min", features: ["Everything in classic", "Gel polish, lasts 2–3 weeks", "Choice of 100+ colours"], button: ["Book", "/book"], highlight: true },
          { name: "Builder gel", price: "$65", period: "75 min", features: ["Strengthening overlay", "Natural or extended length", "Ideal for weak nails"], button: ["Book", "/book"] },
        ]),
        pricing("Feet", "", [
          { name: "Classic pedicure", price: "$45", period: "50 min", features: ["Soak and exfoliation", "Callus care", "Regular polish"], button: ["Book", "/book"] },
          { name: "Spa pedicure", price: "$60", period: "70 min", features: ["Everything in classic", "Mask and hot towels", "Longer massage"], button: ["Book", "/book"], highlight: true },
        ]),
        faq("Good to know", [["How long does gel last?", "Usually two to three weeks, depending on your nails and daily routine."], ["Can I come without an appointment?", "Yes, when a chair is free. Booking online guarantees your time."], ["What if I need to cancel?", "Let us know at least 24 hours before your appointment so someone else can take it."]]),
        cta("", "Found what you like?", "Book online in a minute.", ["Book now", "/book"]),
      ] },
      { slug: "gallery", title: "Gallery", description: "Nail art and finishes by {brand}.", blocks: [
        header("Gallery", "Our work", "A few recent sets. Add your own photos in the block settings."),
        gallery("salon", "", "", [["Soft French", "Classic, clean and timeless"], ["Rose chrome", "A mirror finish in rose"], ["Minimal art", "Fine lines and dots"], ["Builder gel", "Strong natural nails"], ["Spa pedicure", "Fresh colour for summer"], ["Bridal set", "Soft nudes with pearl detail"]]),
        cta("", "Want this look?", "Bring a photo to your appointment and we'll match it.", ["Book now", "/book"]),
      ] },
      { slug: "about", title: "About", description: "About {brand}.", blocks: [
        header("About us", "A small studio that cares about the details"),
        imageText(art("salon", "art3"), "Our story", "Made for an hour of calm", "Tell your story here: when you opened, what you love about your work and what clients can expect when they visit.", ["Licensed nail technicians", "Clean, well-lit studio", "Quality, cruelty-free products"]),
        team("salon", "Meet the team", "Add each person's photo, name and specialty.", [["Senior nail technician", "Specialises in builder gel and fine nail art."], ["Nail technician", "Known for flawless French and natural sets."], ["Lash & brow artist", "Lifts, tints and shaping."]]),
        cta("", "Come and say hello", "We'd love to see you in the studio.", ["Book a visit", "/book"]),
      ] },
      { slug: "book", title: "Book an appointment", description: "Book an appointment at {brand} online.", blocks: [
        header("Book", "Book your appointment", "Choose a service, then a time that suits you. You'll get a confirmation by email."),
        booking("Choose your service", "Times shown are available right now."),
        icons("Before you come", "3", [["clock", "Arrive on time", "Arriving five minutes early helps us start on time."], ["info", "Cancelling", "Please let us know 24 hours ahead if your plans change."], ["map-pin", "Finding us", "See the map on the contact page."]]),
      ] },
      { slug: "contact", title: "Contact", description: "Contact {brand}: address, hours and phone.", blocks: [
        contactForm("Get in touch", "Questions about a service or a group booking? Send us a message."),
        map("Find us"),
      ] },
    ],
  },

  // ── Restaurant / café ──────────────────────────────────
  {
    id: "bistro", name: "Hearth", category: "Restaurant & café", business: "neighbourhood restaurant and café",
    description: "Warm and appetising, with the menu, the story, reservations and how to find you.",
    theme: theme("template-hearth", { brand: "#2f1f17", brandDark: "#1f140e", brandSoft: "#f1e2d3", accent: "#b35e1b", accentDark: "#964d14", accentSoft: "#f7e4cc", accentInk: "#ffffff", heading: "#2f1f17", bg: "#fbf6ef", surface: "#ffffff", sand: "#f4ebdf", cream: "#fcf8f2", ink: "#2a1d15", inkSoft: "#6b5a4d", line: "#eadccb", lineDark: "#4a3426" }, "editorial", "round", "dark"),
    chrome: { headerLayout: "inline", headerMode: "solid", headerCta: { label: L("Reserve a table"), href: "/reservations" }, footerStyle: "dark",
      footerColumns: footerCols([["Eat with us", [["Menu", "/menu"], ["Reservations", "/reservations"], ["Visit", "/visit"]]], ["About", [["Our story", "/story"]]]]) },
    nav: [{ href: "", label: "Home" }, { href: "menu", label: "Menu" }, { href: "story", label: "Our story" }, { href: "visit", label: "Visit" }, { href: "reservations", label: "Reserve" }],
    pages: () => [
      { slug: "", title: "{brand}", description: "{brand}: seasonal food, good coffee and a warm welcome.", blocks: [
        hero(art("bistro", "hero"), "Kitchen & café", "Seasonal plates, good coffee, warm welcome", "Breakfast, lunch and dinner made from scratch with produce from nearby farms.", ["Reserve a table", "/reservations"], ["See the menu", "/menu"]),
        cards("What we're about", "", [["leaf", "Seasonal & local", "The menu follows the market: what's best this week is on your plate."], ["star", "Made from scratch", "Bread, sauces and desserts are made in our kitchen every day."], ["home", "A place to stay", "Come for a coffee, stay for lunch. Families welcome."]]),
        imageText(art("bistro", "art2"), "Our kitchen", "Simple food, done properly", "Describe your cooking here: the dishes you are proud of, where your ingredients come from and who is behind the stove.", ["Vegetarian and vegan options every day", "Gluten-free on request"], ["Read our story", "/story"]),
        gallery("bistro", "From the kitchen", "", [["Brunch board", ""], ["Wood-fired bread", ""], ["Seasonal tart", ""]]),
        reviews("Guests say"),
        cta("Tonight or this weekend", "Save your table", "Reserve online, or call us for groups of eight or more.", ["Reserve a table", "/reservations"], "", true),
      ] },
      { slug: "menu", title: "Menu", description: "The menu at {brand}.", blocks: [
        header("Menu", "This season's menu", "Our menu changes with the seasons. Ask about today's specials."),
        tabs("", [
          ["Breakfast", menuList([["Farmhouse breakfast", "Eggs your way, sourdough, roasted tomatoes", "$16"], ["Buttermilk pancakes", "Berries, maple, whipped butter", "$14"], ["Avocado toast", "Chili, lime, seeds, poached egg", "$13"]])],
          ["Lunch", menuList([["Market salad", "Leaves, roasted squash, feta, seeds", "$15"], ["Braised beef sandwich", "Pickles, mustard mayo, fries", "$19"], ["Soup of the day", "With house bread", "$9"]])],
          ["Dinner", menuList([["Roast chicken", "Herb jus, potatoes, greens", "$27"], ["Mushroom risotto", "Parmesan, thyme, truffle oil", "$24"], ["Catch of the day", "Ask your server", "MP"]])],
          ["Drinks", menuList([["Espresso drinks", "Locally roasted beans", "$3–6"], ["Fresh juices", "Orange, apple-ginger, green", "$7"], ["Wine & beer", "A short list of local producers", "from $8"]])],
        ]),
        icons("Dietary needs", "3", [["leaf", "Vegetarian & vegan", "Marked on the menu; ask us for more choices."], ["info", "Allergies", "Tell your server: we will tell you exactly what's in each dish."], ["check", "Gluten-free", "Many dishes can be made gluten-free on request."]]),
        cta("", "Hungry yet?", "Reserve a table, or just drop by.", ["Reserve a table", "/reservations"]),
      ] },
      { slug: "story", title: "Our story", description: "The story of {brand}.", blocks: [
        header("Our story", "How it started", "", "left"),
        imageText(art("bistro", "art1"), "Since day one", "A kitchen with a neighbourhood around it", "Tell your story: who started it, why, and what makes your place different. Guests love knowing the people behind the food.", [], ["", ""], true),
        team("bistro", "The people", "Add your chef, your baker and the team out front.", [["Head chef", "Cooks with the seasons."], ["Pastry", "Bakes the bread and desserts every morning."], ["Front of house", "Makes sure every guest feels at home."]]),
        cta("", "Come and taste it", "We're open six days a week.", ["See hours & address", "/visit"]),
      ] },
      { slug: "visit", title: "Visit", description: "Hours and address of {brand}.", blocks: [
        header("Visit", "Hours & location"),
        icons("", "3", [["clock", "Opening hours", "Tue–Fri 8:00–22:00 · Sat–Sun 9:00–22:00 · Closed Mondays"], ["map-pin", "Address", "Add your address in Site info: it appears here and on the map."], ["phone", "Groups & events", "Call us for groups of eight or more and private dinners."]]),
        map("Find us"),
        cta("", "See you soon", "", ["Reserve a table", "/reservations"]),
      ] },
      { slug: "reservations", title: "Reservations", description: "Reserve a table at {brand}.", blocks: [
        header("Reservations", "Reserve a table", "Choose a time below. For eight or more, please send us a message."),
        booking("Choose a time", ""),
        contactForm("Groups and private events", "Tell us the date, the number of guests and anything we should know."),
      ] },
    ],
  },

  // ── Clinic / wellness ─────────────────────────────────
  {
    id: "clinic", name: "Calm", category: "Clinic & wellness", business: "health and wellness clinic (physiotherapy, massage, counselling or similar)",
    description: "Calm and reassuring, with treatments, the team, a first-visit guide and online booking.",
    theme: theme("template-calm", { brand: "#12344d", brandDark: "#0b2537", brandSoft: "#e3eef4", accent: "#1f7f74", accentDark: "#186a61", accentSoft: "#dcf1ee", accentInk: "#ffffff", heading: "#12344d", bg: "#f6fbfc", surface: "#ffffff", sand: "#eef5f7", cream: "#f9fcfd", ink: "#14283a", inkSoft: "#5a6b78", line: "#dde8ec", lineDark: "#24506d" }, "minimal", "soft", "light"),
    chrome: { headerLayout: "inline", headerMode: "solid", headerCta: { label: L("Book a visit"), href: "/book" }, footerStyle: "dark",
      footerColumns: footerCols([["Care", [["Treatments", "/treatments"], ["Your first visit", "/first-visit"], ["Book", "/book"]]], ["Clinic", [["Our team", "/team"], ["Contact", "/contact"]]]]) },
    nav: [{ href: "", label: "Home" }, { href: "treatments", label: "Treatments" }, { href: "team", label: "Our team" }, { href: "first-visit", label: "First visit" }, { href: "contact", label: "Contact" }],
    pages: () => [
      { slug: "", title: "{brand}", description: "{brand}: care that listens. Book a visit online.", blocks: [
        hero(art("clinic", "hero"), "Clinic", "Care that listens, treatment that works", "Assessment, treatment and a clear plan, from people who take the time to understand you.", ["Book a visit", "/book"], ["Our treatments", "/treatments"]),
        icons("", "3", [["check", "Registered practitioners", "Add your professional registrations and insurance details."], ["clock", "Appointments this week", "Morning, evening and weekend times available."], ["shield", "Direct billing", "List the insurers you bill directly, if any."]]),
        cards("Treatments", "Tell visitors what you treat and how you can help.", [["user", "Assessment", "A thorough first assessment and a plan we agree on together."], ["hard-hat", "Hands-on treatment", "Manual therapy and exercise matched to your goals."], ["leaf", "Ongoing care", "Follow-ups and a home programme between visits."]]),
        steps("Your first visit", "What to expect, step by step.", [["Book online", "Choose a time and tell us briefly why you're coming."], ["Assessment", "We listen, examine and explain what we find."], ["Your plan", "A clear plan, with how many visits and what you can do at home."]]),
        reviews("From our patients"),
        cta("Feeling ready?", "Book your first visit", "Most people are seen within a few days.", ["Book a visit", "/book"], "", true),
      ] },
      { slug: "treatments", title: "Treatments", description: "Treatments at {brand}.", blocks: [
        header("Treatments", "How we can help"),
        icons("", "2", [["user", "Back and neck pain", "Describe how you treat it and what results people can expect."], ["award", "Sports injuries", "Return to sport safely, with a plan for prevention."], ["leaf", "Recovery after surgery", "Rebuild strength and confidence step by step."], ["clock", "Headaches and posture", "Practical changes for desk work and daily life."]]),
        pricing("Fees", "Ask whether your insurance covers your visits.", [
          { name: "First visit", price: "$110", period: "60 min", features: ["Full assessment", "First treatment", "Your plan and home programme"], button: ["Book", "/book"], highlight: true },
          { name: "Follow-up", price: "$85", period: "40 min", features: ["Treatment", "Progress check", "Updated exercises"], button: ["Book", "/book"] },
        ]),
        faq("Questions", [["Do I need a referral?", "Usually not. Check with your insurer if you plan to claim."], ["What should I wear?", "Comfortable clothes you can move in."], ["How many visits will I need?", "We'll give you an estimate after your first assessment."]]),
      ] },
      { slug: "team", title: "Our team", description: "The team at {brand}.", blocks: [
        header("Our team", "People who take the time"),
        team("clinic", "", "Add each practitioner's photo, name, registration and specialty.", [["Clinic director", "Specialty and years of practice."], ["Practitioner", "Specialty and areas of interest."], ["Practitioner", "Specialty and languages spoken."], ["Front desk", "Bookings, billing and questions."]]),
        cta("", "Book with any of our team", "", ["Book a visit", "/book"]),
      ] },
      { slug: "first-visit", title: "Your first visit", description: "What to expect at your first visit to {brand}.", blocks: [
        header("First visit", "What to expect"),
        steps("", "", [["Before", "Book online and fill in a short form; it saves time at the clinic."], ["During", "An unhurried conversation and assessment, then a first treatment."], ["After", "A written plan and exercises you can do at home."]]),
        icons("Practical details", "3", [["map-pin", "Finding us", "Directions and parking on the contact page."], ["clock", "Arrive early", "Five minutes early gives you time to settle in."], ["info", "Cancelling", "Please give 24 hours' notice if you can't make it."]]),
        cta("", "Ready for your first visit?", "", ["Book a visit", "/book"]),
      ] },
      { slug: "book", title: "Book", description: "Book a visit at {brand}.", blocks: [
        header("Book", "Book a visit", "Choose a treatment and a time. You'll receive a confirmation by email."),
        booking("Choose a treatment", ""),
      ] },
      { slug: "contact", title: "Contact", description: "Contact {brand}.", blocks: [
        contactForm("Contact the clinic", "Not sure what you need? Send us a message and we'll call you back."),
        map("Find the clinic"),
      ] },
    ],
  },

  // ── Trades / contractor ───────────────────────────────
  {
    id: "builder", name: "Sturdy", category: "Trades & contractors", business: "home renovation and construction contractor",
    description: "Bold and trustworthy, with services, projects, the process and a quote request.",
    theme: theme("template-sturdy", { brand: "#1f2933", brandDark: "#14191f", brandSoft: "#e6e9ec", accent: "#f59e0b", accentDark: "#9a6105", accentSoft: "#fdf0d5", accentInk: "#1f2933", heading: "#1f2933", bg: "#f6f7f8", surface: "#ffffff", sand: "#eef0f2", cream: "#fafbfb", ink: "#1b2229", inkSoft: "#59636e", line: "#dfe3e7", lineDark: "#39434d" }, "bold", "sharp", "dark"),
    chrome: { headerLayout: "inline", headerMode: "solid", headerCta: { label: L("Get a quote"), href: "/quote" }, footerStyle: "dark", topBar: { enabled: true, text: L("Licensed & insured · Free estimates"), contact: true, social: false },
      footerColumns: footerCols([["Services", [["Renovations", "/services"], ["Projects", "/projects"]]], ["Company", [["About", "/about"], ["Get a quote", "/quote"]]]]) },
    nav: [{ href: "", label: "Home" }, { href: "services", label: "Services" }, { href: "projects", label: "Projects" }, { href: "about", label: "About" }, { href: "quote", label: "Get a quote" }],
    pages: () => [
      { slug: "", title: "{brand}", description: "{brand}: renovations done right, on time and on budget.", blocks: [
        hero(art("builder", "hero"), "Renovation & construction", "Built right. On time. On budget.", "Kitchens, bathrooms, basements and additions, with one team from first sketch to final clean-up.", ["Get a free quote", "/quote"], ["See our projects", "/projects"]),
        stats([["15+", "Years building"], ["250+", "Projects finished"], ["2-year", "Workmanship warranty"], ["48h", "Quote turnaround"]], true),
        cards("What we build", "", [["home", "Kitchens", "Layouts that work, cabinets that last, finishes you'll love."], ["tools", "Bathrooms", "Walk-in showers, heated floors, tile done properly."], ["building", "Basements & additions", "More space for the way you live."]]),
        steps("How we work", "No surprises, from estimate to hand-over.", [["Visit & estimate", "We look at the space and give you a written, itemised quote."], ["Plan", "Drawings, permits, materials and a schedule you sign off."], ["Build", "A site lead you can call, and weekly updates."], ["Hand-over", "A final walk-through and your warranty in writing."]]),
        gallery("builder", "Recent projects", "", [["Open-plan kitchen", "Full renovation"], ["Spa bathroom", "Walk-in shower"], ["Finished basement", "Family room and office"]]),
        reviews("What homeowners say"),
        cta("Free, no-obligation estimate", "Planning a project?", "Tell us about it and we'll come and take a look.", ["Get a quote", "/quote"], "", true),
      ] },
      { slug: "services", title: "Services", description: "Renovation and construction services by {brand}.", blocks: [
        header("Services", "One team for the whole job"),
        icons("", "2", [["home", "Kitchen renovations", "Design, cabinets, counters, plumbing and electrical, coordinated."], ["tools", "Bathroom renovations", "From quick refreshes to full gut-and-rebuild."], ["building", "Basements", "Waterproofing, framing, flooring and finishing."], ["hammer", "Additions & decks", "Plans, permits and the build itself."], ["ruler", "Design help", "Layouts and material choices that fit your budget."], ["shield", "Repairs", "Water damage, structural fixes and inspections."]]),
        faq("Common questions", [["Do you handle permits?", "Yes, we prepare and file the permits your project needs."], ["How do payments work?", "A deposit to book, then payments at agreed milestones."], ["Do you offer a warranty?", "Yes: describe your workmanship warranty here."]]),
        cta("", "Let's talk about your project", "", ["Get a quote", "/quote"]),
      ] },
      { slug: "projects", title: "Projects", description: "Projects by {brand}.", blocks: [
        header("Projects", "Recent work", "Replace these with photos of your own projects."),
        gallery("builder", "", "", [["Open-plan kitchen", "Full renovation"], ["Spa bathroom", "Walk-in shower"], ["Finished basement", "Family room and office"], ["Rear addition", "Kitchen extension"], ["Cedar deck", "Two levels with lighting"], ["Laundry room", "Built-in storage"]]),
        cta("", "Want results like these?", "", ["Get a quote", "/quote"]),
      ] },
      { slug: "about", title: "About", description: "About {brand}.", blocks: [
        imageText(art("builder", "art4"), "About us", "A local company that answers the phone", "Tell your story: how long you've been building, the area you serve and what you promise every client.", ["Licensed and fully insured", "Written warranty on workmanship", "Clean, respectful crews"]),
        team("builder", "The crew", "Add your project managers and trades.", [["Owner & project lead", "Runs every job from estimate to hand-over."], ["Site lead", "Keeps the work on schedule."], ["Design coordinator", "Helps with layouts and materials."]]),
        cta("", "Work with us", "", ["Get a quote", "/quote"]),
      ] },
      { slug: "quote", title: "Get a quote", description: "Request a free estimate from {brand}.", blocks: [
        header("Free estimate", "Tell us about your project", "We reply within one business day to set up a visit."),
        contactForm("Request a quote", "Describe the work, the rough size and when you'd like to start.", "full"),
        map("Our service area"),
      ] },
    ],
  },

  // ── Creative portfolio ────────────────────────────────
  {
    id: "portfolio", name: "Frame", category: "Creative portfolio", business: "independent creative studio (photography, design or illustration)",
    description: "Dark and image-led: selected work up front, the studio, services and a project enquiry.",
    theme: theme("template-frame", { brand: "#17171a", brandDark: "#0b0b0d", brandSoft: "#26262b", accent: "#e8c46a", accentDark: "#c9a44e", accentSoft: "#2a2418", accentInk: "#1a1508", heading: "#f5f4f2", bg: "#111114", surface: "#18181c", sand: "#1d1d22", cream: "#151519", ink: "#e9e7e2", inkSoft: "#a3a09a", line: "#2c2c33", lineDark: "#3a3a42" }, "bold", "sharp", "dark"),
    chrome: { headerLayout: "inline", headerMode: "overlay", headerCta: { label: L("Start a project"), href: "/contact" }, footerStyle: "dark" },
    nav: [{ href: "", label: "Home" }, { href: "work", label: "Work" }, { href: "studio", label: "Studio" }, { href: "contact", label: "Contact" }],
    pages: () => [
      { slug: "", title: "{brand}", description: "{brand}: independent studio for identity, digital and art direction.", blocks: [
        hero(art("portfolio", "hero"), "Independent studio", "Considered work. Lasting impression.", "Identity, digital and art direction for brands that care about detail.", ["See the work", "/work"], ["Start a project", "/contact"]),
        gallery("portfolio", "Selected work", "", [["Northlight", "Identity system"], ["Field Notes", "Editorial design"], ["Atlas", "Website and product"]]),
        cards("Disciplines", "", [["star", "Identity", "Names, marks and systems that feel inevitable."], ["grid", "Digital", "Websites and products, designed and built."], ["image", "Art direction", "Photography, campaigns and editorial."]]),
        reviews("Kind words"),
        cta("Now booking", "Have a project in mind?", "We take on a few new projects each season.", ["Start a conversation", "/contact"]),
      ] },
      { slug: "work", title: "Work", description: "Selected work by {brand}.", blocks: [
        pageHero("portfolio", "Work", "Selected projects", "Replace these with your own projects; link each one to a page about it."),
        gallery("portfolio", "", "", [["Northlight", "Identity system"], ["Field Notes", "Editorial design"], ["Atlas", "Website and product"], ["Harbour", "Packaging"], ["Meridian", "Campaign photography"], ["Quiet Rooms", "Book design"]]),
        cta("", "Like what you see?", "", ["Start a project", "/contact"]),
      ] },
      { slug: "studio", title: "Studio", description: "About {brand}.", blocks: [
        pageHero("portfolio", "Studio", "Small by design", "A tight team, direct access, no hand-offs."),
        text("<h2>Approach</h2><p>Describe how you work: the questions you ask first, how you present ideas and how you work with clients from brief to launch.</p><h2>Clients</h2><p>List the kinds of clients you work with, or a few names you are proud of (with their permission).</p>"),
        pricing("Ways to work together", "", [
          { name: "Project", price: "From $4,000", features: ["A defined scope", "Fixed fee", "Typically 4–8 weeks"], button: ["Enquire", "/contact"] },
          { name: "Retainer", price: "From $2,000", period: "month", features: ["Ongoing design support", "Priority scheduling", "Monthly planning call"], button: ["Enquire", "/contact"], highlight: true },
        ]),
      ] },
      { slug: "contact", title: "Contact", description: "Start a project with {brand}.", blocks: [
        pageHero("portfolio", "Contact", "Start a project", "Tell us what you're making, your timeline and your budget range."),
        contactForm("Project enquiry", "We reply within two working days.", "full"),
      ] },
    ],
  },

  // ── Consultant / professional ─────────────────────────
  {
    id: "counsel", name: "Counsel", category: "Consultant & professional", business: "professional services firm (consulting, accounting, legal or coaching)",
    description: "Trustworthy and polished, with services, how you work, credentials and a consultation booking.",
    theme: theme("template-counsel", { brand: "#14213d", brandDark: "#0d1830", brandSoft: "#e5e9f2", accent: "#b8901f", accentDark: "#7a5f12", accentSoft: "#f5ecd3", accentInk: "#14213d", heading: "#14213d", bg: "#f8f7f3", surface: "#ffffff", sand: "#f0eee7", cream: "#fbfaf7", ink: "#1b2333", inkSoft: "#5b6372", line: "#e3e0d6", lineDark: "#2a3a63" }, "elegant", "soft", "dark"),
    chrome: { headerLayout: "inline", headerMode: "solid", headerCta: { label: L("Book a consultation"), href: "/contact" }, footerStyle: "dark",
      footerColumns: footerCols([["Services", [["What we do", "/services"], ["Approach", "/approach"]]], ["Firm", [["About", "/about"], ["Contact", "/contact"]]]]) },
    nav: [{ href: "", label: "Home" }, { href: "services", label: "Services" }, { href: "approach", label: "Approach" }, { href: "about", label: "About" }, { href: "contact", label: "Contact" }],
    pages: () => [
      { slug: "", title: "{brand}", description: "{brand}: clear advice and practical results.", blocks: [
        hero(art("counsel", "hero"), "Advisory", "Clear advice. Practical results.", "We help owners and leaders make better decisions, with plain language and a plan you can act on.", ["Book a consultation", "/contact"], ["Our services", "/services"]),
        stats([["20+", "Years of experience"], ["Independent", "No commissions"], ["1:1", "A partner on every file"], ["24h", "Reply time"]], true),
        cards("How we help", "", [["chart", "Strategy", "Where to focus, what to stop and how to measure it."], ["shield", "Risk & compliance", "Know your obligations and meet them simply."], ["award", "Growth", "Pricing, financing and the next step for your business."]]),
        steps("Working together", "", [["Introductory call", "A free 30-minute call to understand your situation."], ["Proposal", "A fixed-fee proposal with scope and timeline."], ["Delivery", "Regular check-ins and clear deliverables."]]),
        reviews("Client feedback"),
        cta("First call is free", "Let's talk", "Tell us what's on your mind; we'll tell you honestly if we can help.", ["Book a consultation", "/contact"], "", true),
      ] },
      { slug: "services", title: "Services", description: "Services offered by {brand}.", blocks: [
        header("Services", "What we do"),
        icons("", "2", [["chart", "Business strategy", "Plans and priorities for the next twelve months."], ["building", "Finance & funding", "Budgets, forecasts and conversations with lenders."], ["shield", "Compliance", "Policies, filings and reviews done on time."], ["user", "Leadership coaching", "One-to-one support for owners and managers."]]),
        pricing("Engagements", "Fixed fees, agreed in advance.", [
          { name: "Advisory session", price: "$250", period: "90 min", features: ["One focused question", "Written summary", "Clear next steps"], button: ["Book", "/contact"] },
          { name: "Project", price: "From $3,500", features: ["Defined scope", "Fixed fee", "Deliverables you own"], button: ["Enquire", "/contact"], highlight: true },
          { name: "Retainer", price: "From $1,500", period: "month", features: ["Ongoing support", "Monthly review", "Priority access"], button: ["Enquire", "/contact"] },
        ]),
      ] },
      { slug: "approach", title: "Approach", description: "How {brand} works.", blocks: [
        header("Approach", "How we work", "", "left"),
        text("<h2>Plain language</h2><p>Explain your principles: how you keep things simple, how you price and how you stay accountable.</p><h2>Independent</h2><p>Describe your independence and how you handle conflicts of interest.</p>"),
        faq("Questions clients ask", [["How are fees set?", "Fixed fees agreed before we start: no surprise invoices."], ["Who will I work with?", "A senior partner, from the first call to the last."], ["Can we start small?", "Yes: many clients begin with a single advisory session."]]),
      ] },
      { slug: "about", title: "About", description: "About {brand}.", blocks: [
        imageText(art("counsel", "art5"), "About", "Experience you can rely on", "Introduce the firm: when it started, who it serves and what clients can count on.", ["Add your professional designations", "Add memberships and associations"]),
        team("counsel", "Partners", "Add each partner's photo, name and expertise.", [["Managing partner", "Area of expertise."], ["Partner", "Area of expertise."], ["Senior advisor", "Area of expertise."]]),
      ] },
      { slug: "contact", title: "Contact", description: "Contact {brand}.", blocks: [
        header("Contact", "Book a consultation", "Choose a time for a free introductory call, or send a message."),
        booking("Choose a time", ""),
        contactForm("Send a message", "We reply within one business day."),
      ] },
    ],
  },

  // ── Fitness ───────────────────────────────────────────
  {
    id: "pulse", name: "Pulse", category: "Fitness & studio", business: "fitness studio or gym (classes and personal training)",
    description: "Energetic and dark, with classes, timetable, trainers, memberships and a free trial.",
    theme: theme("template-pulse", { brand: "#0f172a", brandDark: "#070b16", brandSoft: "#1c2740", accent: "#a3e635", accentDark: "#84cc16", accentSoft: "#26330f", accentInk: "#0b1220", heading: "#f8fafc", bg: "#0b1120", surface: "#111a2e", sand: "#131d33", cream: "#0e1627", ink: "#e2e8f0", inkSoft: "#94a3b8", line: "#22304b", lineDark: "#2f3f5f" }, "bold", "round", "dark"),
    chrome: { headerLayout: "inline", headerMode: "overlay", headerCta: { label: L("Free trial"), href: "/join" }, footerStyle: "dark" },
    nav: [{ href: "", label: "Home" }, { href: "classes", label: "Classes" }, { href: "trainers", label: "Trainers" }, { href: "membership", label: "Membership" }, { href: "join", label: "Free trial" }],
    pages: () => [
      { slug: "", title: "{brand}", description: "{brand}: strength, conditioning and classes for every level.", blocks: [
        hero(art("pulse", "hero"), "Training studio", "Stronger every week", "Small-group classes and personal training for every level, with coaches who know your name.", ["Book a free trial", "/join"], ["See classes", "/classes"]),
        stats([["40+", "Classes a week"], ["12", "Max per class"], ["6am", "First class"], ["All", "Levels welcome"]], true),
        cards("Train your way", "", [["bolt", "Strength", "Lift with good form and steady progress."], ["chart", "Conditioning", "Intervals that build engine and endurance."], ["leaf", "Mobility", "Move better, recover faster."]]),
        pricing("Memberships", "No joining fee. Cancel with 30 days' notice.", [
          { name: "Drop-in", price: "$25", period: "class", features: ["Any class", "No commitment"], button: ["Book", "/join"] },
          { name: "Unlimited", price: "$149", period: "month", features: ["Unlimited classes", "Open gym", "Monthly check-in"], button: ["Become a member", "/join"], highlight: true },
          { name: "Personal training", price: "$80", period: "session", features: ["1:1 coaching", "Programme and tracking"], button: ["Enquire", "/join"] },
        ]),
        reviews("Members say"),
        cta("First class free", "Try us out", "Book your free trial class: just bring water and trainers.", ["Book a free trial", "/join"]),
      ] },
      { slug: "classes", title: "Classes", description: "Classes and timetable at {brand}.", blocks: [
        pageHero("pulse", "Classes", "Timetable", "A sample week. Update it in the block settings."),
        tabs("", [
          ["Mon–Wed–Fri", "<ul><li><strong>06:00</strong> Strength</li><li><strong>12:15</strong> Express conditioning</li><li><strong>18:00</strong> Strength</li><li><strong>19:15</strong> Mobility</li></ul>"],
          ["Tue–Thu", "<ul><li><strong>06:00</strong> Conditioning</li><li><strong>12:15</strong> Core & mobility</li><li><strong>18:00</strong> Conditioning</li></ul>"],
          ["Weekend", "<ul><li><strong>09:00</strong> Team workout</li><li><strong>10:30</strong> Beginners' class</li></ul>"],
        ]),
        icons("Class types", "3", [["bolt", "Strength", "Barbell and dumbbell training in small groups."], ["chart", "Conditioning", "Intervals on bikes, rowers and the floor."], ["leaf", "Mobility", "Stretching and control for better movement."]]),
      ] },
      { slug: "trainers", title: "Trainers", description: "The coaches at {brand}.", blocks: [
        pageHero("pulse", "Trainers", "Your coaches", "Certified coaches who know your name and your goals."),
        team("pulse", "", "Add each coach's photo, name, certifications and focus.", [["Head coach", "Strength and programming."], ["Coach", "Conditioning and endurance."], ["Coach", "Mobility and rehab-friendly training."]]),
        cta("", "Train with us", "", ["Book a free trial", "/join"]),
      ] },
      { slug: "membership", title: "Membership", description: "Membership options at {brand}.", blocks: [
        pageHero("pulse", "Membership", "Simple membership", "No joining fee. Cancel with 30 days' notice."),
        pricing("", "", [
          { name: "Drop-in", price: "$25", period: "class", features: ["Any class", "No commitment"], button: ["Book", "/join"] },
          { name: "Unlimited", price: "$149", period: "month", features: ["Unlimited classes", "Open gym", "Monthly check-in"], button: ["Become a member", "/join"], highlight: true },
          { name: "10-class pass", price: "$200", features: ["Use within 3 months", "Share with a friend"], button: ["Buy", "/join"] },
        ]),
        faq("Questions", [["I'm a beginner. Is that OK?", "Absolutely: every class has options for every level."], ["Can I freeze my membership?", "Yes, for travel or injury, up to two months a year."], ["What should I bring?", "Water, a towel and indoor trainers."]]),
      ] },
      { slug: "join", title: "Free trial", description: "Book a free trial class at {brand}.", blocks: [
        pageHero("pulse", "Free trial", "Book your free class", "Pick a class and a time; we'll see you there."),
        booking("Choose a class", ""),
        map("Find the studio"),
      ] },
    ],
  },

  // ── Events / venue ────────────────────────────────────
  {
    id: "gather", name: "Gather", category: "Events & venues", business: "event planner or event venue (weddings, parties, corporate events)",
    description: "Warm and celebratory, with event types, packages, the venue, planning steps and enquiries.",
    theme: theme("template-gather", { brand: "#23263a", brandDark: "#1a1c2b", brandSoft: "#e9e8f0", accent: "#b65a41", accentDark: "#9a4a35", accentSoft: "#f9e2db", accentInk: "#ffffff", heading: "#23263a", bg: "#fbf8f5", surface: "#ffffff", sand: "#f3eee8", cream: "#fdfbf8", ink: "#232533", inkSoft: "#626474", line: "#e9e2da", lineDark: "#3b3f5c" }, "editorial", "round", "light"),
    chrome: { headerLayout: "centered", headerMode: "solid", headerCta: { label: L("Check a date"), href: "/enquire" }, footerStyle: "dark",
      footerColumns: footerCols([["Events", [["Weddings & parties", "/events"], ["Packages", "/packages"], ["The venue", "/venue"]]], ["Plan", [["FAQ", "/faq"], ["Enquire", "/enquire"]]]]) },
    nav: [{ href: "", label: "Home" }, { href: "events", label: "Events" }, { href: "packages", label: "Packages" }, { href: "venue", label: "The venue" }, { href: "enquire", label: "Enquire" }],
    pages: () => [
      { slug: "", title: "{brand}", description: "{brand}: weddings, celebrations and events, beautifully planned.", blocks: [
        hero(art("gather", "hero"), "Events & celebrations", "Moments worth gathering for", "Weddings, birthdays and company events, planned with care and hosted beautifully.", ["Check your date", "/enquire"], ["See packages", "/packages"]),
        cards("What we host", "", [["star", "Weddings", "Ceremonies and receptions, from intimate to grand."], ["award", "Celebrations", "Birthdays, anniversaries and family gatherings."], ["building", "Corporate", "Launches, dinners, workshops and parties."]]),
        gallery("gather", "Recent events", "", [["Garden wedding", ""], ["Winter gala", ""], ["Team summer party", ""]]),
        steps("Planning, simplified", "", [["Check your date", "Tell us the date, guest count and type of event."], ["Visit & plan", "Tour the space and build your plan with our coordinator."], ["Celebrate", "We handle the details on the day."]]),
        reviews("Kind words"),
        cta("Dates fill quickly", "Check availability", "Send us your date and we'll reply within a day.", ["Enquire now", "/enquire"]),
      ] },
      { slug: "events", title: "Events", description: "Events hosted by {brand}.", blocks: [
        header("Events", "Every kind of gathering"),
        imageText(art("gather", "art1"), "Weddings", "Your day, your way", "Describe your wedding offer: ceremony options, capacity, catering and what's included.", ["Ceremony and reception in one place", "Dedicated coordinator"], ["See packages", "/packages"]),
        imageText(art("gather", "art3"), "Corporate", "Events your team will remember", "Describe your corporate offer: room layouts, equipment, catering and accessibility.", ["Audio-visual equipment", "Flexible layouts"], ["Enquire", "/enquire"], true),
      ] },
      { slug: "packages", title: "Packages", description: "Event packages at {brand}.", blocks: [
        header("Packages", "Packages & prices", "Starting prices: every event gets a tailored quote."),
        pricing("", "", [
          { name: "Intimate", price: "From $3,500", period: "up to 40 guests", features: ["Venue for 5 hours", "Tables, chairs and linens", "Coordinator on the day"], button: ["Enquire", "/enquire"] },
          { name: "Classic", price: "From $8,500", period: "up to 120 guests", features: ["Venue for 8 hours", "Catering package", "Lighting and sound"], button: ["Enquire", "/enquire"], highlight: true },
          { name: "Grand", price: "From $15,000", period: "up to 250 guests", features: ["Full-day venue", "Premium catering", "Full planning service"], button: ["Enquire", "/enquire"] },
        ]),
      ] },
      { slug: "venue", title: "The venue", description: "The venue at {brand}.", blocks: [
        header("The venue", "Spaces for every event"),
        gallery("gather", "", "", [["Main hall", "Up to 250 guests"], ["Garden", "Ceremonies and cocktails"], ["Terrace", "Sunset drinks"], ["Private dining room", "Up to 30 guests"]]),
        icons("Practical details", "3", [["map-pin", "Location", "Add your address in Site info."], ["home", "Accessibility", "Describe step-free access and facilities."], ["info", "Parking", "Describe parking and transport options."]]),
        map("Find us"),
      ] },
      { slug: "faq", title: "FAQ", description: "Questions about events at {brand}.", blocks: [
        header("FAQ", "Questions, answered"),
        faq("", [["How far ahead should we book?", "Six to twelve months for weddings; a few weeks for smaller events."], ["Can we bring our own caterer?", "Describe your policy here."], ["Is there a deposit?", "Describe your deposit and payment schedule here."], ["What happens if it rains?", "Describe your indoor back-up options here."]]),
        cta("", "Still have questions?", "", ["Ask us", "/enquire"]),
      ] },
      { slug: "enquire", title: "Enquire", description: "Check availability at {brand}.", blocks: [
        header("Enquire", "Check your date", "Tell us the date, the number of guests and the kind of event."),
        contactForm("Event enquiry", "We reply within one business day.", "full"),
      ] },
    ],
  },
];

export const siteTemplate = (id: string) => SITE_TEMPLATES.find((t) => t.id === id);

/** A template's menu as site navigation. */
export const templateNav = (t: SiteTemplateDef): NavItem[] => t.nav.map((x) => ({ id: uid(), href: x.href, label: L(x.label) }));

/** Every picture slot of a page's blocks with its generated-photo prompt (for "Generate photos"). */
export function photoSlots(t: SiteTemplateDef, page: TemplatePage): { blockId: string; path: (string | number)[]; prompt: string }[] {
  const out: { blockId: string; path: (string | number)[]; prompt: string }[] = [];
  const subject = (title: unknown) => (title && typeof title === "object" ? (title as Localized).en : "") || "";
  for (const blk of page.blocks) {
    const d = blk.data;
    if (blk.type === "hero" && typeof d.image === "string") out.push({ blockId: blk.id, path: ["image"], prompt: `${t.business}, inviting interior, natural light, professional photograph, wide shot, no people's faces, no text` });
    if (blk.type === "imageText" && typeof d.image === "string") out.push({ blockId: blk.id, path: ["image"], prompt: `${t.business}, ${subject(d.title)}, detail photograph, natural light, no text` });
    if (blk.type === "gallery") (d.items as { title?: unknown }[]).forEach((it, i) => out.push({ blockId: blk.id, path: ["items", i, "image"], prompt: `${t.business}, ${subject(it.title)}, professional photograph, no text` }));
  }
  return out;
}
