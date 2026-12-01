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

/** The settings that can differ per device. */
export interface DeviceStyle { spaceTop?: Space; spaceBottom?: Space; width?: Width; align?: Align; hidden?: boolean }
export interface BlockStyle extends DeviceStyle {
  background?: Background;
  /** #rrggbb when background is "custom". */
  customBg?: string;
  text?: (typeof TEXTS)[number];
  /** In-page link target (#services). */
  anchor?: string;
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

/** Only known keys and values survive (styles arrive from the editor, imports and AI). */
export function cleanStyle(raw: unknown): BlockStyle | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const device = (d: unknown): DeviceStyle | undefined => {
    if (!d || typeof d !== "object") return undefined;
    const o = d as Record<string, unknown>;
    const s: DeviceStyle = { spaceTop: pick(o.spaceTop, SPACES), spaceBottom: pick(o.spaceBottom, SPACES), width: pick(o.width, WIDTHS), align: pick(o.align, ALIGNS), hidden: o.hidden === true ? true : undefined };
    return prune(s);
  };
  const s: BlockStyle = {
    ...device(r),
    background: pick(r.background, BACKGROUNDS),
    customBg: color(r.customBg),
    text: pick(r.text, TEXTS),
    anchor: safeAnchor(r.anchor),
    tablet: device(r.tablet),
    mobile: device(r.mobile),
  };
  return prune(s);
}
function prune<T extends object>(o: T): T | undefined {
  const out = Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "default" && v !== "auto")) as T;
  return Object.keys(out).length ? out : undefined;
}

function deviceRules(sel: string, s: DeviceStyle | undefined, edit: boolean): string {
  if (!s) return "";
  const r: string[] = [];
  const inner = `${sel}>:is(section,div,article),${sel}>:is(section,div,article)>:is(.container-page,div)`;
  if (s.spaceTop && s.spaceTop !== "default") r.push(`${inner}{padding-top:0!important;margin-top:0!important}${sel}{padding-top:${SPACE_PX[s.spaceTop]}}`);
  if (s.spaceBottom && s.spaceBottom !== "default") r.push(`${inner}{padding-bottom:0!important;margin-bottom:0!important}${sel}{padding-bottom:${SPACE_PX[s.spaceBottom]}}`);
  if (s.width && s.width !== "default") r.push(`${sel} .container-page{${WIDTH_RULE[s.width]}}`);
  if (s.align && s.align !== "default") r.push(`${sel}{text-align:${s.align}}`);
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
  if (bg || text) out.push(`${sel}{${bg ? `background:${bg};${surfaces}` : ""}${text}${text ? "color:var(--color-ink);" : ""}}`);
  out.push(deviceRules(sel, s, edit));
  const tablet = deviceRules(sel, s.tablet, edit);
  const mobile = deviceRules(sel, s.mobile, edit);
  if (tablet) out.push(`@media (max-width:1023.98px){${tablet}}`);
  if (mobile) out.push(`@media (max-width:767.98px){${mobile}}`);
  return out.join("");
}

/** The value in effect on a device (mobile falls back to tablet, then desktop), for the editor's controls. */
export function effectiveStyle(style: BlockStyle | undefined, device: Device): DeviceStyle {
  const base: DeviceStyle = { spaceTop: style?.spaceTop, spaceBottom: style?.spaceBottom, width: style?.width, align: style?.align, hidden: style?.hidden };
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
