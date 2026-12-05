/**
 * 4.0: ready page layouts for "New page › Start from a layout". Each is a list of ordinary blocks with real,
 * editable copy (English and French) that a small business can keep or rewrite: nothing here is placeholder
 * Latin and nothing links outside the site. Pictures are left for the owner to choose.
 */
import { BLOCKS, type Block, type BlockType, type Localized } from "./types";
import type { BlockStyle } from "./block-style";

const L = (en: string, fr: string): Localized => ({ en, fr }) as Localized;
type Spec = { type: BlockType; data?: Record<string, unknown>; style?: BlockStyle };

export interface PageLayout {
  id: string;
  name: Localized;
  description: Localized;
  /** Block types in order, for the picker's small preview. */
  outline: BlockType[];
  blocks: () => Block[];
}

let seq = 0;
const id = () => `${Date.now().toString(36).slice(-5)}${(seq++ % 1296).toString(36).padStart(2, "0")}${Math.random().toString(36).slice(2, 5)}`;
function build(specs: Spec[]): Block[] {
  return specs.map((s) => {
    const data = { ...BLOCKS[s.type].defaults(), ...(s.data ?? {}) };
    if (s.type === "columns") {
      const cols = (s.data?.columns as { blocks: Spec[] }[] | undefined) ?? [];
      data.columns = cols.map((c) => ({ blocks: build(c.blocks) }));
    }
    return { id: id(), type: s.type, data, ...(s.style ? { style: s.style } : {}) } as Block;
  });
}
const layout = (l: Omit<PageLayout, "outline" | "blocks"> & { specs: Spec[] }): PageLayout => ({
  id: l.id, name: l.name, description: l.description, outline: l.specs.map((s) => s.type), blocks: () => build(l.specs),
});

export const PAGE_LAYOUTS: PageLayout[] = [
  layout({
    id: "about",
    name: L("About us", "À propos"),
    description: L("Your story, what you believe in, the team and a call to action.", "Votre histoire, vos valeurs, l'équipe et un appel à l'action."),
    specs: [
      { type: "header", data: { eyebrow: L("About us", "À propos"), title: L("A small team that cares about the details", "Une petite équipe attentive aux détails"), subtitle: L("Who we are, how we work and why our clients come back.", "Qui nous sommes, comment nous travaillons et pourquoi nos clients reviennent.") } },
      { type: "imageText", data: { eyebrow: L("Our story", "Notre histoire"), title: L("How it started", "Nos débuts"), body: L("Tell visitors how your business began, what you set out to do differently and what you are proud of today.", "Racontez comment votre entreprise a commencé, ce que vous vouliez faire autrement et ce dont vous êtes fiers aujourd'hui.") } },
      { type: "iconList", data: { title: L("What we believe in", "Nos valeurs"), columns: "3", items: [
        { icon: "star", title: L("Quality first", "La qualité d'abord"), text: L("We take the time to do it right.", "Nous prenons le temps de bien faire.") },
        { icon: "shield", title: L("Honest advice", "Des conseils honnêtes"), text: L("Clear prices and no surprises.", "Des prix clairs et aucune surprise.") },
        { icon: "leaf", title: L("Care", "Le soin"), text: L("For our clients, our team and our community.", "Pour nos clients, notre équipe et notre communauté.") },
      ] }, style: { background: "surface" } },
      { type: "team", data: { title: L("Meet the team", "L'équipe"), subtitle: L("The people you will work with.", "Les personnes avec qui vous travaillerez."), members: [
        { image: "", name: L("Name", "Nom"), role: L("Founder", "Fondatrice"), bio: L("", ""), href: "" },
        { image: "", name: L("Name", "Nom"), role: L("Specialist", "Spécialiste"), bio: L("", ""), href: "" },
        { image: "", name: L("Name", "Nom"), role: L("Specialist", "Spécialiste"), bio: L("", ""), href: "" },
      ] } },
      { type: "cta", data: { title: L("Let's work together", "Travaillons ensemble"), subtitle: L("Tell us what you need and we will get back to you within a day.", "Dites-nous ce dont vous avez besoin, nous vous répondons sous 24 heures."), buttonLabel: L("Contact us", "Nous joindre"), buttonHref: "/contact" } },
    ],
  }),
  layout({
    id: "services",
    name: L("Services", "Services"),
    description: L("What you offer, how it works, prices and common questions.", "Vos services, le déroulement, les prix et les questions fréquentes."),
    specs: [
      { type: "header", data: { eyebrow: L("Services", "Services"), title: L("What we can do for you", "Ce que nous pouvons faire pour vous"), subtitle: L("Choose a service below or contact us for something tailored.", "Choisissez un service ci-dessous ou contactez-nous pour une demande sur mesure.") } },
      { type: "cards", data: { items: [
        { icon: "star", title: L("Service one", "Service un"), text: L("Describe what is included and who it is for.", "Décrivez ce qui est inclus et à qui il s'adresse.") },
        { icon: "award", title: L("Service two", "Service deux"), text: L("Describe what is included and who it is for.", "Décrivez ce qui est inclus et à qui il s'adresse.") },
        { icon: "tools", title: L("Service three", "Service trois"), text: L("Describe what is included and who it is for.", "Décrivez ce qui est inclus et à qui il s'adresse.") },
      ] } },
      { type: "steps", data: { title: L("How it works", "Comment ça marche"), items: [
        { step: "1", title: L("Get in touch", "Contactez-nous"), text: L("Book online or send us a message.", "Réservez en ligne ou envoyez-nous un message.") },
        { step: "2", title: L("We plan it with you", "On planifie ensemble"), text: L("A clear plan and price before we start.", "Un plan et un prix clairs avant de commencer.") },
        { step: "3", title: L("Enjoy the result", "Profitez du résultat"), text: L("We follow up to make sure you are happy.", "Nous faisons un suivi pour nous assurer de votre satisfaction.") },
      ] }, style: { background: "surface" } },
      { type: "pricing" },
      { type: "faq", data: { title: L("Questions", "Questions"), items: [
        { q: L("How do I book?", "Comment réserver ?"), a: L("Use the booking page or call us.", "Utilisez la page de réservation ou appelez-nous.") },
        { q: L("Can I change my appointment?", "Puis-je modifier mon rendez-vous ?"), a: L("Yes, with the link in your confirmation email.", "Oui, avec le lien de votre courriel de confirmation.") },
      ] } },
      { type: "cta", data: { title: L("Ready when you are", "Prêts quand vous l'êtes"), buttonLabel: L("Book now", "Réserver"), buttonHref: "/booking" } },
    ],
  }),
  layout({
    id: "contact",
    name: L("Contact", "Contact"),
    description: L("A message form next to your details, and a map.", "Un formulaire à côté de vos coordonnées, et une carte."),
    specs: [
      { type: "header", data: { eyebrow: L("Contact", "Contact"), title: L("We would love to hear from you", "Nous serions ravis de vous lire"), subtitle: L("Send a message, call or visit us.", "Écrivez-nous, appelez ou passez nous voir.") } },
      { type: "columns", data: { layout: "1-1", gap: "l", columns: [
        { blocks: [{ type: "contactForm", data: { title: L("Send a message", "Envoyer un message"), subtitle: L("We reply within one business day.", "Nous répondons en un jour ouvrable.") } }] },
        { blocks: [{ type: "iconList", data: { title: L("Visit or call", "Visite ou appel"), columns: "1", items: [
          { icon: "phone", title: L("Phone", "Téléphone"), text: L("Add your number in Site info", "Ajoutez votre numéro dans Infos du site") },
          { icon: "mail", title: L("Email", "Courriel"), text: L("hello@yourdomain.com", "bonjour@votredomaine.com") },
          { icon: "clock", title: L("Hours", "Heures"), text: L("Mon–Fri 9:00–18:00", "Lun–ven 9 h–18 h") },
        ] } }] },
      ] } },
      { type: "map", data: { title: L("Find us", "Nous trouver"), address: "" } },
    ],
  }),
  layout({
    id: "booking",
    name: L("Book online", "Réserver en ligne"),
    description: L("Your live booking form with what to expect and your policy.", "Votre formulaire de réservation, ce qui vous attend et votre politique."),
    specs: [
      { type: "header", data: { eyebrow: L("Book online", "Réserver en ligne"), title: L("Book your appointment", "Réservez votre rendez-vous"), subtitle: L("Pick a service, a day and a time. You will get a confirmation by email.", "Choisissez un service, un jour et une heure. Vous recevrez une confirmation par courriel.") } },
      { type: "booking", data: { title: L("", ""), subtitle: L("", "") } },
      { type: "iconList", data: { title: L("Good to know", "Bon à savoir"), columns: "3", items: [
        { icon: "clock", title: L("Arrive on time", "Arrivez à l'heure"), text: L("Late arrivals may shorten your appointment.", "Un retard peut écourter votre rendez-vous.") },
        { icon: "refresh", title: L("Change or cancel", "Modifier ou annuler"), text: L("Please give us 24 hours' notice.", "Merci de nous prévenir 24 heures à l'avance.") },
        { icon: "shield", title: L("Clean and safe", "Propre et sûr"), text: L("Tools are cleaned and sterilized between clients.", "Les outils sont nettoyés et stérilisés entre chaque client.") },
      ] }, style: { background: "surface" } },
    ],
  }),
  layout({
    id: "pricing",
    name: L("Prices", "Tarifs"),
    description: L("Plans or price list, what's included and questions.", "Forfaits ou liste de prix, ce qui est inclus et questions."),
    specs: [
      { type: "header", data: { eyebrow: L("Prices", "Tarifs"), title: L("Simple, clear prices", "Des prix simples et clairs"), subtitle: L("No hidden fees.", "Aucuns frais cachés.") } },
      { type: "pricing", data: { title: L("", ""), subtitle: L("", "") } },
      { type: "faq", data: { title: L("About prices", "À propos des prix"), items: [
        { q: L("Are taxes included?", "Les taxes sont-elles incluses ?"), a: L("Prices are before tax.", "Les prix sont avant taxes.") },
        { q: L("Do you offer gift cards?", "Offrez-vous des cartes-cadeaux ?"), a: L("Yes, ask us or buy one online.", "Oui, demandez-nous ou achetez-en une en ligne.") },
      ] } },
      { type: "cta", data: { title: L("Questions about a price?", "Une question sur un prix ?"), buttonLabel: L("Contact us", "Nous joindre"), buttonHref: "/contact" } },
    ],
  }),
  layout({
    id: "gallery",
    name: L("Gallery", "Galerie"),
    description: L("A picture grid with a short introduction and a call to action.", "Une grille de photos, une courte introduction et un appel à l'action."),
    specs: [
      { type: "header", data: { eyebrow: L("Gallery", "Galerie"), title: L("Recent work", "Nos réalisations"), subtitle: L("A few of our favourites.", "Quelques-unes de nos préférées.") } },
      { type: "gallery", data: { title: L("", ""), subtitle: L("", ""), items: [] } },
      { type: "cta", data: { title: L("Like what you see?", "Ça vous plaît ?"), buttonLabel: L("Book now", "Réserver"), buttonHref: "/booking" } },
    ],
  }),
  layout({
    id: "faq",
    name: L("Questions (FAQ)", "Questions (FAQ)"),
    description: L("Answers to common questions, with a contact link.", "Réponses aux questions fréquentes, avec un lien de contact."),
    specs: [
      { type: "header", data: { eyebrow: L("FAQ", "FAQ"), title: L("Questions and answers", "Questions et réponses") } },
      { type: "faq", data: { title: L("", ""), items: [
        { q: L("Where are you located?", "Où êtes-vous situés ?"), a: L("See the address on our contact page.", "Voir l'adresse sur notre page contact.") },
        { q: L("What are your hours?", "Quelles sont vos heures ?"), a: L("Our hours are on the contact page.", "Nos heures sont sur la page contact.") },
        { q: L("How do I pay?", "Comment payer ?"), a: L("Card, debit or cash.", "Carte, débit ou comptant.") },
      ] } },
      { type: "cta", data: { title: L("Still have a question?", "Encore une question ?"), buttonLabel: L("Ask us", "Demandez-nous"), buttonHref: "/contact" } },
    ],
  }),
  layout({
    id: "landing",
    name: L("Landing page", "Page d'atterrissage"),
    description: L("One offer: a strong top, benefits, proof, price and one button.", "Une offre : un haut fort, les avantages, des preuves, le prix et un bouton."),
    specs: [
      { type: "hero", data: { eyebrow: L("New", "Nouveau"), title: L("One clear promise to your visitor", "Une promesse claire à votre visiteur"), subtitle: L("Say who it is for and what they get, in one sentence.", "Dites pour qui c'est et ce qu'on y gagne, en une phrase."), primaryLabel: L("Get started", "Commencer"), primaryHref: "/contact" } },
      { type: "iconList", data: { title: L("Why choose us", "Pourquoi nous choisir"), columns: "3", items: [
        { icon: "bolt", title: L("Fast", "Rapide"), text: L("Booked in minutes.", "Réservé en quelques minutes.") },
        { icon: "star", title: L("Loved", "Apprécié"), text: L("Rated by real clients.", "Noté par de vrais clients.") },
        { icon: "shield", title: L("Guaranteed", "Garanti"), text: L("Not happy? We make it right.", "Pas satisfait ? On corrige.") },
      ] } },
      { type: "testimonials", data: { title: L("What clients say", "Ce que disent nos clients"), items: [] }, style: { background: "surface" } },
      { type: "pricing", data: { title: L("Choose your option", "Choisissez votre option") } },
      { type: "cta", data: { title: L("Ready?", "Prêt ?"), buttonLabel: L("Get started", "Commencer"), buttonHref: "/contact" } },
    ],
  }),
];

export function pageLayout(id: string): PageLayout | undefined {
  return PAGE_LAYOUTS.find((l) => l.id === id);
}
