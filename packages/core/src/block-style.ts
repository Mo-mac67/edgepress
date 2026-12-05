/**
 * Per-block design settings (Properties › Style in the editor): background, text colour, space above and below,
 * width, alignment, visibility and an anchor, with separate values for tablet and mobile. They compile to a
 * small CSS rule scoped to the block, built only from fixed tokens and sanitised colours (nothing typed by the
 * user reaches the CSS as-is). Colours work by overriding the theme's variables inside the block, so every
 * block type follows them without knowing about styles.
 */
import type { Block } from "./types";

export const SPACES = ["default", "none", "s", "m", "l", "xl"] as const;
export const WIDTHS = ["default", "narrow", "wide", "full"] as const;
export const ALIGNS = ["default", "start", "center", "end"] as const;
export const BACKGROUNDS = ["default", "surface", "sand", "cream", "brand", "accent", "dark", "custom"] as const;
export const TEXTS = ["auto", "light", "dark"] as const;
export type Space = (typeof SPACES)[number];
export type Width = (typeof WIDTHS)[number];
export type Align = (typeof ALIGNS)[number];
export type Background = (typeof BACKGROUNDS)[number];
// 3.8
export const HEADING_SIZES = ["default", "s", "m", "l", "xl", "xxl"] as const;
export const TEXT_SIZES = ["default", "s", "m", "l"] as const;
export const MIN_HEIGHTS = ["default", "s", "m", "l", "screen"] as const;
/** 4.0: height of the block's picture (hero, image, image + text, gallery tiles), per device. */
export const MEDIA_HEIGHTS = ["default", "s", "m", "l", "xl"] as const;
export const OVERLAYS = ["none", "dark", "light", "brand"] as const;
export const BORDERS = ["none", "thin", "thick"] as const;
export const RADII_STYLE = ["default", "none", "s", "m", "l", "xl"] as const;
export const SHADOWS = ["none", "s", "m", "l"] as const;
export const VALIGNS = ["default", "start", "center", "end"] as const;
export const SPACINGS = ["default", "tight", "wide"] as const;
export type HeadingSize = (typeof HEADING_SIZES)[number];
export type TextSize = (typeof TEXT_SIZES)[number];
export type MinHeight = (typeof MIN_HEIGHTS)[number];
export type MediaHeight = (typeof MEDIA_HEIGHTS)[number];

/** The settings that can differ per device. */
export interface DeviceStyle { spaceTop?: Space; spaceBottom?: Space; width?: Width; align?: Align; hidden?: boolean; headingSize?: HeadingSize; textSize?: TextSize; minHeight?: MinHeight; mediaHeight?: MediaHeight }
export interface BlockStyle extends DeviceStyle {
  background?: Background;
  /** #rrggbb when background is "custom". */
  customBg?: string;
  text?: (typeof TEXTS)[number];
  /** In-page link target (#services). */
  anchor?: string;
  // 3.8: picture, colour wash and frame of the block.
  /** A media URL (/api/media/…) or an https:// image behind the block. */
  bgImage?: string;
  bgSize?: "cover" | "contain";
  bgPosition?: "center" | "top" | "bottom";
  overlay?: (typeof OVERLAYS)[number];
  /** 10…90 (percent) */
  overlayOpacity?: number;
  /** Two colours and an angle: a gradient background. */
  gradFrom?: string;
  gradTo?: string;
  gradAngle?: number;
  border?: (typeof BORDERS)[number];
  borderColor?: string;
  radius?: (typeof RADII_STYLE)[number];
  shadow?: (typeof SHADOWS)[number];
  /** Where the content sits when the block is taller than it (minHeight). */
  vAlign?: (typeof VALIGNS)[number];
  letterSpacing?: (typeof SPACINGS)[number];
  uppercase?: boolean;
  tablet?: DeviceStyle;
  mobile?: DeviceStyle;
}
export type Device = "desktop" | "tablet" | "mobile";
export const DEVICE_WIDTH: Record<Device, number> = { desktop: 1440, tablet: 768, mobile: 390 };

const SPACE_PX: Record<Exclude<Space, "default">, string> = { none: "0", s: "1.5rem", m: "3rem", l: "5rem", xl: "8rem" };
const WIDTH_RULE: Record<Exclude<Width, "default">, string> = {
  narrow: "max-width:46rem",
  wide: "max-width:90rem",
  full: "max-width:none;padding-left:0;padding-right:0",
};
const pick = <T extends string>(v: unknown, list: readonly T[]): T | undefined => (list.includes(v as T) ? (v as T) : undefined);
const color = (v: unknown): string | undefined => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : undefined);
export const safeAnchor = (v: unknown): string | undefined => (typeof v === "string" && /^[a-z][a-z0-9_-]{0,40}$/i.test(v) ? v : undefined);
export const safeBlockId = (id: string): string => id.replace(/[^a-zA-Z0-9_-]/g, "");
/** An image URL that can go inside url("…") as-is: our media, or https without quotes, brackets or spaces. */
export const safeImageUrl = (v: unknown): string | undefined =>
  typeof v === "string" && v.length <= 600 && /^(\/api\/media\/[\w.-]+|https:\/\/[^\s"'()<>\\]+)$/.test(v) ? v : undefined;
const num = (v: unknown, min: number, max: number, step: number): number | undefined =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? Math.round(v / step) * step : undefined;

/** Only known keys and values survive (styles arrive from the editor, imports and AI). */
export function cleanStyle(raw: unknown): BlockStyle | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const device = (d: unknown): DeviceStyle | undefined => {
    if (!d || typeof d !== "object") return undefined;
    const o = d as Record<string, unknown>;
    const s: DeviceStyle = { spaceTop: pick(o.spaceTop, SPACES), spaceBottom: pick(o.spaceBottom, SPACES), width: pick(o.width, WIDTHS), align: pick(o.align, ALIGNS), hidden: o.hidden === true ? true : undefined, headingSize: pick(o.headingSize, HEADING_SIZES), textSize: pick(o.textSize, TEXT_SIZES), minHeight: pick(o.minHeight, MIN_HEIGHTS), mediaHeight: pick(o.mediaHeight, MEDIA_HEIGHTS) };
    return prune(s);
  };
  const s: BlockStyle = {
    ...device(r),
    background: pick(r.background, BACKGROUNDS),
    customBg: color(r.customBg),
    text: pick(r.text, TEXTS),
    anchor: safeAnchor(r.anchor),
    bgImage: safeImageUrl(r.bgImage),
    bgSize: r.bgSize === "contain" ? "contain" : r.bgSize === "cover" ? "cover" : undefined,
    bgPosition: pick(r.bgPosition, ["center", "top", "bottom"] as const),
    overlay: pick(r.overlay, OVERLAYS),
    overlayOpacity: num(r.overlayOpacity, 10, 90, 10),
    gradFrom: color(r.gradFrom),
    gradTo: color(r.gradTo),
    gradAngle: num(r.gradAngle, 0, 315, 45),
    border: pick(r.border, BORDERS),
    borderColor: color(r.borderColor),
    radius: pick(r.radius, RADII_STYLE),
    shadow: pick(r.shadow, SHADOWS),
    vAlign: pick(r.vAlign, VALIGNS),
    letterSpacing: pick(r.letterSpacing, SPACINGS),
    uppercase: r.uppercase === true ? true : undefined,
    tablet: device(r.tablet),
    mobile: device(r.mobile),
  };
  return prune(s);
}
function prune<T extends object>(o: T): T | undefined {
  const out = Object.fromEntries(Object.entries(o).filter(([k, v]) => v !== undefined && v !== "default" && v !== "auto" && !(v === "none" && NONE_IS_UNSET.has(k)))) as T;
  return Object.keys(out).length ? out : undefined;
}

const NONE_IS_UNSET = new Set(["overlay", "border", "shadow"]);
const HEADING_PX: Record<Exclude<HeadingSize, "default">, string> = { s: "1.5rem", m: "2rem", l: "2.75rem", xl: "3.5rem", xxl: "4.5rem" };
const TEXT_PX: Record<Exclude<TextSize, "default">, string> = { s: "0.9rem", m: "1rem", l: "1.15rem" };
const HEIGHT: Record<Exclude<MinHeight, "default">, string> = { s: "16rem", m: "28rem", l: "40rem", screen: "100svh" };
// Pictures in blocks ([data-ep-media]) and the hero's own height ([data-ep-hero]), which is a share of the screen.
const MEDIA_PX: Record<Exclude<MediaHeight, "default">, string> = { s: "12rem", m: "20rem", l: "30rem", xl: "42rem" };
const HERO_VH: Record<Exclude<MediaHeight, "default">, string> = { s: "40svh", m: "60svh", l: "80svh", xl: "100svh" };
const RADIUS_PX: Record<string, string> = { none: "0", s: "0.375rem", m: "0.75rem", l: "1.25rem", xl: "2rem" };
const SHADOW_CSS: Record<string, string> = { s: "0 1px 3px rgba(0,0,0,.12)", m: "0 8px 24px rgba(0,0,0,.14)", l: "0 20px 50px rgba(0,0,0,.2)" };
const OVERLAY_RGB: Record<string, string> = { dark: "0,0,0", light: "255,255,255" };

function deviceRules(sel: string, s: DeviceStyle | undefined, edit: boolean): string {
  if (!s) return "";
  const r: string[] = [];
  const inner = `${sel}>:is(section,div,article),${sel}>:is(section,div,article)>:is(.container-page,div)`;
  if (s.spaceTop && s.spaceTop !== "default") r.push(`${inner}{padding-top:0!important;margin-top:0!important}${sel}{padding-top:${SPACE_PX[s.spaceTop]}}`);
  if (s.spaceBottom && s.spaceBottom !== "default") r.push(`${inner}{padding-bottom:0!important;margin-bottom:0!important}${sel}{padding-bottom:${SPACE_PX[s.spaceBottom]}}`);
  if (s.width && s.width !== "default") r.push(`${sel} .container-page{${WIDTH_RULE[s.width]}}`);
  if (s.align && s.align !== "default") r.push(`${sel}{text-align:${s.align}}`);
  if (s.headingSize && s.headingSize !== "default") r.push(`${sel} :is(h1,h2,.section-title){font-size:${HEADING_PX[s.headingSize]}!important;line-height:1.15}`);
  if (s.textSize && s.textSize !== "default") r.push(`${sel} :is(p,li,blockquote){font-size:${TEXT_PX[s.textSize]}}`);
  if (s.minHeight && s.minHeight !== "default") r.push(`${sel}{min-height:${HEIGHT[s.minHeight]}}`);
  if (s.mediaHeight && s.mediaHeight !== "default") r.push(`${sel} [data-ep-media]{aspect-ratio:auto!important;height:${MEDIA_PX[s.mediaHeight]}}${sel} [data-ep-hero]{min-height:${HERO_VH[s.mediaHeight]}!important}`);
  // The canvas keeps hidden blocks selectable, faded and striped; visitors do not get them at all.
  if (s.hidden) r.push(edit ? `${sel}{opacity:.35;background-image:repeating-linear-gradient(45deg,transparent 0 10px,rgba(0,0,0,.06) 10px 20px)}` : `${sel}{display:none!important}`);
  return r.join("");
}

const DARK = new Set<Background>(["brand", "accent", "dark"]);
const LIGHT_TEXT = "--color-ink:#ffffff;--color-heading:#ffffff;--color-ink-soft:rgba(255,255,255,.78);--color-line:rgba(255,255,255,.22);";
const DARK_TEXT = "--color-ink:#161821;--color-heading:#161821;--color-ink-soft:#5f6577;--color-line:#e7e8f0;";

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The CSS of one block's style, scoped to [data-ep-s="<id>"]; "" when the block has none. */
export function blockStyleCss(block: Pick<Block, "id" | "style">, edit = false): string {
  const s = cleanStyle(block.style);
  if (!s) return "";
  const sel = `[data-ep-s="${safeBlockId(block.id)}"]`;
  const out: string[] = [];
  const bg = s.background === "custom" ? s.customBg : s.background === "surface" ? "var(--color-surface)" : s.background === "sand" ? "var(--color-sand)" : s.background === "cream" ? "var(--color-cream)" : s.background === "brand" ? "var(--color-brand)" : s.background === "accent" ? "var(--color-accent)" : s.background === "dark" ? "#111318" : undefined;
  const darkBg = (s.background && DARK.has(s.background)) || (s.background === "custom" && !!s.customBg && luminance(s.customBg) < 0.45);
  const text = s.text === "light" || (s.text !== "dark" && darkBg) ? LIGHT_TEXT : s.text === "dark" ? DARK_TEXT : "";
  // Text that only inherits its colour (headings, plain paragraphs) follows too: the colour is set here again.
  // Surfaces inside the block take the background. A theme colour is never set to itself (a custom property that
  // refers to itself is invalid, and the background would disappear).
  const surfaces = bg ? ["surface", "sand", "cream", "bg"].filter((v) => bg !== `var(--color-${v})`).map((v) => `--color-${v}:${bg};`).join("") : "";
  // 3.8: a picture or gradient sits behind the block (sections inside turn transparent so it shows), with an
  // optional colour wash in front of the picture.
  const layers: string[] = [];
  const sizes: string[] = [];
  const alpha = (s.overlayOpacity ?? 50) / 100;
  const wash = s.overlay && s.overlay !== "none" ? (s.overlay === "brand" ? `color-mix(in srgb,var(--color-brand) ${Math.round(alpha * 100)}%,transparent)` : `rgba(${OVERLAY_RGB[s.overlay]},${alpha})`) : "";
  if (wash && (s.bgImage || (s.gradFrom && s.gradTo))) { layers.push(`linear-gradient(${wash},${wash})`); sizes.push("cover"); }
  if (s.bgImage) { layers.push(`url("${s.bgImage}")`); sizes.push(s.bgSize ?? "cover"); }
  if (s.gradFrom && s.gradTo) { layers.push(`linear-gradient(${s.gradAngle ?? 180}deg,${s.gradFrom},${s.gradTo})`); sizes.push("cover"); }
  const picture = layers.length > 0;
  const clear = picture ? "--color-surface:transparent;--color-sand:transparent;--color-cream:transparent;--color-bg:transparent;" : "";
  const darkPicture = picture && !text && ((wash !== "" && (s.overlay === "dark" || s.overlay === "brand") && alpha >= 0.4) || (!s.bgImage && !!s.gradFrom && !!s.gradTo && luminance(s.gradFrom) < 0.45 && luminance(s.gradTo) < 0.45));
  const textVars = text || (darkPicture && s.text !== "dark" ? LIGHT_TEXT : "");
  if (bg || textVars || picture) {
    const back = picture ? `background-color:${bg ?? "transparent"};background-image:${layers.join(",")};background-size:${sizes.join(",")};background-position:${s.bgPosition ?? "center"};background-repeat:no-repeat;${clear}` : bg ? `background:${bg};${surfaces}` : "";
    out.push(`${sel}{${back}${textVars}${textVars ? "color:var(--color-ink);" : ""}}`);
  }
  // Frame: border, corners, shadow (the block is clipped to its corners).
  const frame: string[] = [];
  if (s.border && s.border !== "none") frame.push(`border:${s.border === "thick" ? 3 : 1}px solid ${s.borderColor ?? "var(--color-line)"}`);
  if (s.radius && s.radius !== "default") frame.push(`border-radius:${RADIUS_PX[s.radius]};overflow:hidden`);
  if (s.shadow && s.shadow !== "none") frame.push(`box-shadow:${SHADOW_CSS[s.shadow]}`);
  if (frame.length) out.push(`${sel}{${frame.join(";")}}`);
  if (s.vAlign && s.vAlign !== "default") out.push(`${sel}{display:flex;flex-direction:column;justify-content:${s.vAlign === "start" ? "flex-start" : s.vAlign === "end" ? "flex-end" : "center"}}`);
  if (s.letterSpacing && s.letterSpacing !== "default") out.push(`${sel} :is(h1,h2,h3){letter-spacing:${s.letterSpacing === "tight" ? "-0.02em" : "0.08em"}}`);
  if (s.uppercase) out.push(`${sel} :is(h1,h2,h3){text-transform:uppercase}`);
  out.push(deviceRules(sel, s, edit));
  const tablet = deviceRules(sel, s.tablet, edit);
  const mobile = deviceRules(sel, s.mobile, edit);
  if (tablet) out.push(`@media (max-width:1023.98px){${tablet}}`);
  if (mobile) out.push(`@media (max-width:767.98px){${mobile}}`);
  return out.join("");
}

/** The value in effect on a device (mobile falls back to tablet, then desktop), for the editor's controls. */
export function effectiveStyle(style: BlockStyle | undefined, device: Device): DeviceStyle {
  const base: DeviceStyle = { spaceTop: style?.spaceTop, spaceBottom: style?.spaceBottom, width: style?.width, align: style?.align, hidden: style?.hidden, headingSize: style?.headingSize, textSize: style?.textSize, minHeight: style?.minHeight, mediaHeight: style?.mediaHeight };
  if (device === "desktop") return base;
  const withTablet = { ...base, ...prune(style?.tablet ?? {}) };
  return device === "tablet" ? withTablet : { ...withTablet, ...prune(style?.mobile ?? {}) };
}

/** Sets one device-specific value: desktop edits the base, tablet and mobile store overrides. */
export function setDeviceStyle(style: BlockStyle | undefined, device: Device, key: keyof DeviceStyle, value: DeviceStyle[keyof DeviceStyle]): BlockStyle | undefined {
  const s: BlockStyle = { ...(style ?? {}) };
  if (device === "desktop") (s as Record<string, unknown>)[key] = value;
  else s[device] = { ...(s[device] ?? {}), [key]: value };
  return cleanStyle(s);
}
