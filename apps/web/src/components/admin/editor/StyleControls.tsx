"use client";

import { Icon, type AdminIconName } from "../AdminIcon";
import {
  ALIGNS, BACKGROUNDS, SPACES, TEXTS, WIDTHS, cleanStyle, effectiveStyle, safeAnchor, setDeviceStyle,
  type BlockStyle, type Device, type DeviceStyle,
} from "@edgepress/core/block-style";

const t = (s: string) => s; // marks interface text for the admin catalog
const SPACE_NAME: Record<string, string> = { default: t("Auto"), none: t("None"), s: "S", m: "M", l: "L", xl: "XL" };
const WIDTH_NAME: Record<string, string> = { default: t("Auto"), narrow: t("Narrow"), wide: t("Wide"), full: t("Full") };
const BG_NAME: Record<string, string> = { default: t("Auto"), surface: t("Surface"), sand: t("Muted"), cream: t("Cream"), brand: t("Brand"), accent: t("Accent"), dark: t("Dark"), custom: t("Custom") };
const BG_SWATCH: Record<string, string> = { default: "transparent", surface: "var(--color-surface)", sand: "#f4f2eb", cream: "#faf9f4", brand: "#3a3632", accent: "#0f6cbd", dark: "#111318", custom: "conic-gradient(red,yellow,lime,cyan,blue,magenta,red)" };
const ALIGN_ICON: Record<string, AdminIconName | null> = { default: null, start: "align-start", center: "align-center", end: "align-end" };

function Segmented<T extends string>({ label, value, options, names, onChange, icons }: { label: string; value: T; options: readonly T[]; names?: Record<string, string>; onChange: (v: T) => void; icons?: Record<string, AdminIconName | null> }) {
  return (
    <div className="ed-field">
      <span className="ed-label">{label}</span>
      <div className="ed-seg" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button key={o} type="button" role="radio" aria-checked={value === o} title={names?.[o] ?? o} onClick={() => onChange(o)}>
            {icons?.[o] ? <Icon name={icons[o]!} size={16} /> : names?.[o] ?? o}
            {icons?.[o] && <span className="sr-only">{names?.[o] ?? o}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Properties › Style. Space, width, alignment and visibility are set per device: Desktop is the base, Tablet and
 * Mobile change only what you change there (marked, with a reset). Background, text colour and anchor apply on
 * every device.
 */
export function StyleControls({ style, device, onChange }: { style: BlockStyle | undefined; device: Device; onChange: (s: BlockStyle | undefined) => void }) {
  const eff = effectiveStyle(style, device);
  const override = (k: keyof DeviceStyle) => device !== "desktop" && style?.[device]?.[k] !== undefined;
  const set = <K extends keyof DeviceStyle>(k: K, v: DeviceStyle[K]) => onChange(setDeviceStyle(style, device, k, v));
  const reset = (k: keyof DeviceStyle) => {
    if (device === "desktop") return;
    const d = { ...(style?.[device] ?? {}) };
    delete d[k];
    onChange(cleanStyle({ ...style, [device]: d }));
  };
  const setAll = (patch: Partial<BlockStyle>) => onChange(cleanStyle({ ...style, ...patch }));
  const flag = (k: keyof DeviceStyle) => override(k) && (
    <button type="button" className="ed-override" onClick={() => reset(k)} title={`Use the ${device === "mobile" ? "tablet/desktop" : "desktop"} value again`}>
      {device === "tablet" ? t("Changed for tablet · reset") : t("Changed for mobile · reset")}
    </button>
  );
  return (
    <div className="ed-style">
      <p className="ed-device-note"><Icon name={device} size={14} /><span>{device === "desktop" ? t("Layout settings for desktop") : device === "tablet" ? t("Layout settings for tablet") : t("Layout settings for mobile")}</span></p>
      {device !== "desktop" && <p className="ed-hint">{t("Anything you do not change here follows the larger screen.")}</p>}
      <Segmented label="Space above" value={eff.spaceTop ?? "default"} options={SPACES} names={SPACE_NAME} onChange={(v) => set("spaceTop", v)} />
      {flag("spaceTop")}
      <Segmented label="Space below" value={eff.spaceBottom ?? "default"} options={SPACES} names={SPACE_NAME} onChange={(v) => set("spaceBottom", v)} />
      {flag("spaceBottom")}
      <Segmented label="Content width" value={eff.width ?? "default"} options={WIDTHS} names={WIDTH_NAME} onChange={(v) => set("width", v)} />
      {flag("width")}
      <Segmented label="Text alignment" value={eff.align ?? "default"} options={ALIGNS} names={{ default: t("Auto"), start: t("Start"), center: t("Center"), end: t("End") }} icons={ALIGN_ICON} onChange={(v) => set("align", v)} />
      {flag("align")}
      <label className="ed-check">
        <input type="checkbox" checked={!eff.hidden} onChange={(e) => set("hidden", e.target.checked ? undefined : true)} />
        <span>{device === "desktop" ? t("Show on desktop") : device === "tablet" ? t("Show on tablet") : t("Show on mobile")}</span>
      </label>
      {flag("hidden")}

      <hr className="ed-sep" />
      <div className="ed-field">
        <span className="ed-label">Background (all devices)</span>
        <div className="ed-swatches" role="radiogroup" aria-label="Background">
          {BACKGROUNDS.map((b) => (
            <button key={b} type="button" role="radio" aria-checked={(style?.background ?? "default") === b} title={BG_NAME[b]} onClick={() => setAll({ background: b, customBg: b === "custom" ? style?.customBg ?? "#0f6cbd" : undefined })}>
              <i style={{ background: BG_SWATCH[b] }} />
              <span>{BG_NAME[b]}</span>
            </button>
          ))}
        </div>
        {style?.background === "custom" && (
          <label className="ed-inline">
            <span>Colour</span>
            <input type="color" value={style.customBg ?? "#0f6cbd"} onChange={(e) => setAll({ customBg: e.target.value })} />
            <code>{style.customBg}</code>
          </label>
        )}
      </div>
      <Segmented label="Text colour" value={style?.text ?? "auto"} options={TEXTS} names={{ auto: t("Auto"), light: t("Light"), dark: t("Dark") }} onChange={(v) => setAll({ text: v })} />
      <label className="ed-field">
        <span className="ed-label">Anchor (for links like #services)</span>
        <input className="field" value={style?.anchor ?? ""} placeholder="services" onChange={(e) => setAll({ anchor: safeAnchor(e.target.value.trim()) ?? (e.target.value.trim() ? style?.anchor : undefined) })} />
      </label>
    </div>
  );
}
