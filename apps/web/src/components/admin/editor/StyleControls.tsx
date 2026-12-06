"use client";

import { Icon, type AdminIconName } from "../AdminIcon";
import { MediaField } from "../MediaField";
import {
  ALIGNS, BACKGROUNDS, BORDERS, HEADING_SIZES, MEDIA_HEIGHTS, MIN_HEIGHTS, OVERLAYS, RADII_STYLE, SHADOWS, SPACES, SPACINGS, TEXT_SIZES, TEXTS, VALIGNS, WIDTHS,
  cleanStyle, effectiveStyle, safeAnchor, safeImageUrl, setDeviceStyle,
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
/** Blocks whose picture height can be set (Picture height, per device); columns and sections: the pictures inside. */
const PICTURE_BLOCKS = new Set(["hero", "image", "imageText", "gallery", "columns", "synced"]);

export function StyleControls({ style, device, onChange, blockType }: { style: BlockStyle | undefined; device: Device; onChange: (s: BlockStyle | undefined) => void; blockType?: string }) {
  const pictures = !blockType || PICTURE_BLOCKS.has(blockType);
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
      <Segmented label="Heading size" value={eff.headingSize ?? "default"} options={HEADING_SIZES} names={{ default: t("Auto"), s: "S", m: "M", l: "L", xl: "XL", xxl: "2XL" }} onChange={(v) => set("headingSize", v)} />
      {flag("headingSize")}
      <Segmented label="Text size" value={eff.textSize ?? "default"} options={TEXT_SIZES} names={{ default: t("Auto"), s: "S", m: "M", l: "L" }} onChange={(v) => set("textSize", v)} />
      {flag("textSize")}
      <Segmented label="Minimum height" value={eff.minHeight ?? "default"} options={MIN_HEIGHTS} names={{ default: t("Auto"), s: "S", m: "M", l: "L", screen: t("Screen") }} onChange={(v) => set("minHeight", v)} />
      {flag("minHeight")}
      {pictures && <>
        <Segmented label="Picture height" value={eff.mediaHeight ?? "default"} options={MEDIA_HEIGHTS} names={{ default: t("Auto"), s: "S", m: "M", l: "L", xl: "XL" }} onChange={(v) => set("mediaHeight", v)} />
        {flag("mediaHeight")}
      </>}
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
      <div className="ed-field">
        <span className="ed-label">{t("Background picture (all devices)")}</span>
        <MediaField value={style?.bgImage ?? ""} onChange={(v) => setAll({ bgImage: safeImageUrl(v) })} />
      </div>
      {style?.bgImage && (
        <>
          <Segmented label="Picture fit" value={style.bgSize ?? "cover"} options={["cover", "contain"] as const} names={{ cover: t("Fill"), contain: t("Whole picture") }} onChange={(v) => setAll({ bgSize: v })} />
          <Segmented label="Picture position" value={style.bgPosition ?? "center"} options={["top", "center", "bottom"] as const} names={{ top: t("Top"), center: t("Center"), bottom: t("Bottom") }} onChange={(v) => setAll({ bgPosition: v })} />
        </>
      )}
      <div className="ed-field">
        <span className="ed-label">{t("Gradient")}</span>
        <div className="ed-inline">
          <label className="ed-check"><input type="checkbox" checked={!!(style?.gradFrom && style?.gradTo)} onChange={(e) => setAll(e.target.checked ? { gradFrom: style?.gradFrom ?? "#1f2a44", gradTo: style?.gradTo ?? "#0f6cbd", gradAngle: style?.gradAngle ?? 135 } : { gradFrom: undefined, gradTo: undefined, gradAngle: undefined })} /><span>{t("Use a gradient")}</span></label>
        </div>
        {style?.gradFrom && style?.gradTo && (
          <div className="ed-inline">
            <input type="color" aria-label={t("Gradient start")} value={style.gradFrom} onChange={(e) => setAll({ gradFrom: e.target.value })} />
            <input type="color" aria-label={t("Gradient end")} value={style.gradTo} onChange={(e) => setAll({ gradTo: e.target.value })} />
            <select className="field w-auto" aria-label={t("Gradient angle")} value={style.gradAngle ?? 180} onChange={(e) => setAll({ gradAngle: Number(e.target.value) })}>
              {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => <option key={a} value={a}>{a}°</option>)}
            </select>
          </div>
        )}
      </div>
      {(style?.bgImage || (style?.gradFrom && style?.gradTo)) && (
        <>
          <Segmented label="Colour wash" value={style.overlay ?? "none"} options={OVERLAYS} names={{ none: t("None"), dark: t("Dark"), light: t("Light"), brand: t("Brand") }} onChange={(v) => setAll({ overlay: v })} />
          {style.overlay && style.overlay !== "none" && (
            <label className="ed-inline"><span>{t("Strength")}</span><input type="range" min={10} max={90} step={10} value={style.overlayOpacity ?? 50} onChange={(e) => setAll({ overlayOpacity: Number(e.target.value) })} /><code>{style.overlayOpacity ?? 50}%</code></label>
          )}
        </>
      )}
      <Segmented label="Border" value={style?.border ?? "none"} options={BORDERS} names={{ none: t("None"), thin: t("Thin"), thick: t("Thick") }} onChange={(v) => setAll({ border: v, borderColor: v === "none" ? undefined : style?.borderColor })} />
      {style?.border && style.border !== "none" && (
        <label className="ed-inline"><span>{t("Border colour")}</span><input type="color" value={style.borderColor ?? "#d9dbe3"} onChange={(e) => setAll({ borderColor: e.target.value })} /></label>
      )}
      <Segmented label="Corners" value={style?.radius ?? "default"} options={RADII_STYLE} names={{ default: t("Auto"), none: t("Square"), s: "S", m: "M", l: "L", xl: "XL" }} onChange={(v) => setAll({ radius: v })} />
      <Segmented label="Shadow" value={style?.shadow ?? "none"} options={SHADOWS} names={{ none: t("None"), s: "S", m: "M", l: "L" }} onChange={(v) => setAll({ shadow: v })} />
      <Segmented label="Content position (when taller)" value={style?.vAlign ?? "default"} options={VALIGNS} names={{ default: t("Auto"), start: t("Top"), center: t("Middle"), end: t("Bottom") }} onChange={(v) => setAll({ vAlign: v })} />
      <Segmented label="Heading letter spacing" value={style?.letterSpacing ?? "default"} options={SPACINGS} names={{ default: t("Auto"), tight: t("Tight"), wide: t("Wide") }} onChange={(v) => setAll({ letterSpacing: v })} />
      <label className="ed-check"><input type="checkbox" checked={!!style?.uppercase} onChange={(e) => setAll({ uppercase: e.target.checked || undefined })} /><span>{t("Headings in capitals")}</span></label>
      <Segmented label="Text colour" value={style?.text ?? "auto"} options={TEXTS} names={{ auto: t("Auto"), light: t("Light"), dark: t("Dark") }} onChange={(v) => setAll({ text: v })} />
      <label className="ed-field">
        <span className="ed-label">Anchor (for links like #services)</span>
        <input className="field" value={style?.anchor ?? ""} placeholder="services" onChange={(e) => setAll({ anchor: safeAnchor(e.target.value.trim()) ?? (e.target.value.trim() ? style?.anchor : undefined) })} />
      </label>
    </div>
  );
}
