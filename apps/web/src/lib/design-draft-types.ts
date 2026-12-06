import type { SiteSettings } from "./cms-types";

/** 3.8: header and footer settings a design (a cloned site) may bring; drafted like the theme. */
export const CHROME_KEYS = ["logo", "logoHeight", "headerLayout", "headerMode", "headerCta", "headerTagline", "topBar", "footerColumns", "footerStyle", "social", "phone", "email", "address", "hours"] as const;
export type Chrome = Partial<Pick<SiteSettings, (typeof CHROME_KEYS)[number]>>;
