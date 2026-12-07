import type { AdminIconName } from "../AdminIcon";
import type { BlockType } from "@/lib/cms-types";

/** One icon per block type, chosen for what the block is (the editor, the structure list and the picker). */
export const BLOCK_ICON: Record<BlockType, AdminIconName> = {
  slideshow: "image", hero: "star", header: "text", richtext: "text", image: "image", imageText: "board", cards: "grid",
  stats: "chart", steps: "list", gallery: "grid", testimonials: "quote", cta: "megaphone", faq: "question",
  contactForm: "mail", video: "image", embed: "code", beforeAfter: "image", featuredProject: "building",
  youtubeFeed: "image", newsletter: "mail", payment: "cart", booking: "calendar", googleReviews: "star", giftCard: "gift", html: "code", spacer: "layers",
  columns: "columns", buttons: "select", pricing: "tag", team: "people", logos: "grid", tabs: "board", iconList: "list",
  social: "globe", map: "map-pin", form: "mail", section: "code", synced: "sync",
  // 4.1.2: legacy KingsPro sections
  feature: "image", processFlow: "list", luxHero: "star", innerHero: "star", trustBand: "list", statement: "text",
  showcase: "grid", splitBand: "board", materialBand: "board", leadBand: "megaphone", projectRows: "building",
  processGrid: "list", materialStory: "board", pageEndCta: "megaphone", b2bBand: "building", quotePage: "mail", catalog: "grid", exploreFeature: "image",
};
