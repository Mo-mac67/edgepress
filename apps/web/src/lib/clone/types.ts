/** What capture-script.js returns for one page (3.8 site clone). */
export interface CaptureImage { src: string; alt: string; w: number; h: number }
export interface CaptureLink { label: string; href: string }
export interface CaptureItem {
  title: string; text: string; all: string; img: CaptureImage | null; href: string; quote: string; price: string; list: string[];
  button: CaptureLink | null; box: Box;
}
export interface CaptureField { name: string; label: string; type: string; required: boolean; placeholder: string; options?: string[] }
export interface Box { x: number; y: number; w: number; h: number }
export interface CaptureSection {
  index: number; tag: string; id: string; box: Box; bg: string; bgImage: string; bgImages: string[]; dark: boolean; align: string;
  headings: { level: number; text: string; size: number }[]; texts: string[]; images: CaptureImage[];
  buttons: (CaptureLink & { filled: boolean })[]; links: CaptureLink[]; items: CaptureItem[]; columns: number[] | null;
  frames: { tag: string; src: string; poster: string }[]; faq: { q: string; a: string }[];
  form: { sensitive: boolean; fields: CaptureField[]; submit: string } | null;
  textLength: number; html: string; css: string;
}
export interface CaptureMenuItem extends CaptureLink { children: CaptureLink[] }
export interface Capture {
  version: number; capturedAt: string;
  meta: { url: string; title: string; description: string; lang: string; dir: string; canonical: string; ogImage: string; icon: string; robots: string; generator: string; viewport: { w: number; h: number }; height: number };
  design: {
    text: string[]; backgrounds: string[]; buttons: string[]; headings: string[]; bodyFont: string; displayFont: string; baseSize: number; headingWeight: string;
    buttonRadius: number; buttonUpper: boolean; cardShadows: number; cards: number; container: number | null; pageBg: string;
    fonts: { family: string; weight: string; style: string; urls: string[] }[];
  };
  header: null | {
    box: Box; bg: string; dark: boolean; overlay: boolean; sticky: boolean; layout: "drawer" | "inline" | "centered"; menu: CaptureMenuItem[];
    logo: null | { src?: string; svg?: string; alt?: string; w: number; h: number };
    topBar: null | { text: string; contact: boolean; social: boolean }; cta: CaptureLink | null;
  };
  footer: null | { box: Box; bg: string; dark: boolean; columns: { title: string; links: CaptureLink[] }[]; social: Record<string, string>; copyright: string; text: string };
  contact: { phone: string; email: string; address: string };
  sections: CaptureSection[]; baseCss: string; links: string[]; trackers: boolean;
}

/** One page of a clone package (or of a cloud capture). */
export interface ClonePage {
  n: number; url: string; path: string; title: string; capture: Capture;
  shots: { desktop?: Uint8Array; mobile?: Uint8Array };
}
export interface ClonePackage {
  source: string; startUrl: string; createdAt: string; login: boolean;
  pages: ClonePage[];
  /** Source address → file bytes (pictures, fonts, video). */
  assets: Map<string, Uint8Array>;
  skipped: { url: string; reason: string }[];
}

/** How a page is rebuilt: native blocks where clear and exact sections elsewhere (smart), all native (editable),
 *  or every section as it was (exact). */
export type CloneMode = "smart" | "editable" | "exact";
