type LegalSection = readonly [heading: string, body: string];
interface LegalDoc {
  title: string;
  updated: string;
  sections: readonly LegalSection[];
}

/** New sites get editable placeholder pages. Installers supply their own legal text. */
export const LEGAL: Record<"privacy" | "terms", Record<"en" | "fr", LegalDoc>> = {
  privacy: {
    en: {
      title: "Privacy policy",
      updated: "Awaiting the site operator’s policy",
      sections: [
        ["Privacy notice", "The site operator has not published its privacy notice yet. Contact the operator about how this site handles personal information before submitting any."],
      ],
    },
    fr: {
      title: "Politique de confidentialité",
      updated: "En attente de la politique du responsable du site",
      sections: [
        ["Avis de confidentialité", "Le responsable du site n’a pas encore publié son avis de confidentialité. Contactez-le pour savoir comment ce site traite les renseignements personnels avant d’en transmettre."],
      ],
    },
  },
  terms: {
    en: {
      title: "Terms of use",
      updated: "Awaiting the site operator’s terms",
      sections: [
        ["Terms of use", "The site operator has not published its terms of use yet. Contact the operator if you have questions about using the site."],
      ],
    },
    fr: {
      title: "Conditions d’utilisation",
      updated: "En attente des conditions du responsable du site",
      sections: [
        ["Conditions d’utilisation", "Le responsable du site n’a pas encore publié ses conditions d’utilisation. Contactez-le si vous avez des questions sur l’utilisation du site."],
      ],
    },
  },
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The doc as rich HTML, used to seed the editable CMS page. */
export function legalHtml(kind: "privacy" | "terms", locale: "en" | "fr"): string {
  const doc = LEGAL[kind][locale];
  return doc.sections.map(([heading, body]) => `<h2>${esc(heading)}</h2>\n<p>${esc(body)}</p>`).join("\n");
}
