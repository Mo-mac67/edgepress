"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../AdminIcon";
import { BLOCK_ICON } from "./block-icons";
import { blockSummary } from "./Layers";
import { Modal } from "../ui";
import { BLOCKS, BLOCK_ORDER, tx, type Block, type BlockType, type Page } from "@/lib/cms-types";
import { NESTABLE } from "@edgepress/core/block-tree";
import { fitsColumn, sectionBlocks, type LibrarySection } from "@edgepress/core/sections";
import { DRAG_TYPE } from "@/components/blocks/CanvasBridge";

const t = (s: string) => s; // marks interface text for the admin catalog

export type SectionItem = LibrarySection & { usedOn: { id: string; title: Record<string, string>; slug: string; live: boolean }[] };
export type Library = { sections: SectionItem[]; mayPublish: boolean };
/** Something to put on the page: a new block, a library section (as a copy or synced), or a copy of a block of another page. */
export type InsertItem =
  | { kind: "block"; type: BlockType }
  | { kind: "section"; section: SectionItem; synced: boolean }
  | { kind: "page-block"; block: Block; pageId: string };

/** True when the item may go into a column. */
export function itemFitsColumn(item: InsertItem): boolean {
  if (item.kind === "block") return NESTABLE.has(item.type) && item.type !== "synced";
  if (item.kind === "section") return fitsColumn(sectionBlocks(item.section, true));
  return fitsColumn([item.block]);
}

const GROUPS: { name: string; types: BlockType[] }[] = [
  { name: t("Layout"), types: ["columns", "spacer"] },
  { name: t("Top of page"), types: ["hero", "slideshow", "header"] },
  { name: t("Text and media"), types: ["richtext", "image", "imageText", "gallery", "video", "embed", "beforeAfter", "youtubeFeed", "tabs", "iconList", "map"] },
  { name: t("Sections"), types: ["cards", "stats", "steps", "featuredProject", "testimonials", "googleReviews", "faq", "cta", "pricing", "team", "feature", "processFlow"] },
  { name: t("Links and logos"), types: ["buttons", "social", "logos"] },
  { name: t("Forms and sales"), types: ["contactForm", "form", "newsletter", "booking", "payment", "giftCard"] },
  { name: t("Code"), types: ["section", "html"] },
  // 4.1.2: the KingsPro cabinetry design (looks right with the Forest Lux theme).
  { name: t("Lux design"), types: ["luxHero", "innerHero", "statement", "trustBand", "showcase", "splitBand", "materialBand", "materialStory", "processGrid", "projectRows", "catalog", "b2bBand", "leadBand", "exploreFeature", "pageEndCta", "quotePage"] },
];
type Tab = "blocks" | "sections" | "pages";

/**
 * 4.0 Add: everything that can go on the page, in three tabs.
 *  - Blocks: the block types, by group.
 *  - My sections: the section library (saved with "Save as a section"), inserted as a copy or synced.
 *  - From other pages: any block of another page, as a copy.
 * As a dialog it adds at one place (below a block, or in a column). As the editor's Add panel its items are also
 * dragged onto the page or into Structure; a click adds below the selected block (or at the end).
 */
export function Inserter({ variant, inColumn = false, locale, pageId, library, pages, onLoad, onInsert, onDrag, onRename, onDelete, onClose }: {
  variant: "modal" | "panel";
  inColumn?: boolean;
  locale: string;
  /** The page being edited (left out of "From other pages"). */
  pageId: string;
  library: Library | null;
  pages: Page[] | null;
  /** Loads the library (and with "pages" the site's pages) the first time a tab needs them. */
  onLoad: (what: "library" | "pages") => void;
  onInsert: (item: InsertItem) => void;
  onDrag?: (item: InsertItem | null) => void;
  onRename?: (s: SectionItem) => void;
  onDelete?: (s: SectionItem) => void;
  onClose?: () => void;
}) {
  const [tab, setTab] = useState<Tab>("blocks");
  const [q, setQ] = useState("");
  const [synced, setSynced] = useState(false);
  const [from, setFrom] = useState("");
  const panel = variant === "panel";
  const query = q.trim().toLowerCase();

  useEffect(() => { if (tab !== "blocks" && !library) onLoad("library"); if (tab === "pages" && !pages) onLoad("pages"); }, [tab, library, pages, onLoad]);

  const groups = useMemo(() => {
    const known = new Set(GROUPS.flatMap((g) => g.types));
    const all = [...GROUPS, { name: t("More"), types: BLOCK_ORDER.filter((x) => !known.has(x)) }];
    return all
      .map((g) => ({ ...g, types: g.types.filter((x) => (!inColumn || NESTABLE.has(x)) && (!query || BLOCKS[x].label.toLowerCase().includes(query) || x.toLowerCase().includes(query))) }))
      .filter((g) => g.types.length);
  }, [query, inColumn]);
  const sections = useMemo(() => (library?.sections ?? []).filter((s) => (!query || s.name.toLowerCase().includes(query)) && (!inColumn || fitsColumn(sectionBlocks(s, true)))), [library, query, inColumn]);
  const others = useMemo(() => (pages ?? []).filter((p) => p.id !== pageId && !p.trashed && p.mode !== "html" && (p.staged?.blocks ?? p.blocks).length > 0), [pages, pageId]);
  const source = others.find((p) => p.id === from) ?? others[0];
  const names = useMemo(() => Object.fromEntries((library?.sections ?? []).map((x) => [x.id, x.name])), [library]);
  const sourceBlocks = useMemo(() => (source ? (source.staged?.blocks ?? source.blocks) : []).filter((b) => (!inColumn || fitsColumn([b])) && (!query || `${BLOCKS[b.type]?.label ?? ""} ${blockSummary(b, locale, names)}`.toLowerCase().includes(query))), [source, inColumn, query, locale, names]);

  /**
   * An item: a click (or Enter / Space) adds it; in the panel it can also be dragged. Items are elements with the
   * button role rather than <button>s, because browsers do not start a drag on a real button.
   */
  const act = (item: InsertItem) => ({
    role: "button" as const,
    tabIndex: 0,
    onClick: () => onInsert(item),
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onInsert(item); } },
    ...(panel && onDrag ? {
      draggable: true,
      onDragStart: (e: React.DragEvent) => { e.dataTransfer.setData(DRAG_TYPE, "1"); e.dataTransfer.effectAllowed = "copy"; onDrag(item); },
      onDragEnd: () => onDrag(null),
    } : {}),
  });

  const body = (
    <div className="ed-ins" data-variant={variant}>
      <div className="ed-ins-tabs" role="tablist" aria-label={t("Add")}>
        <button type="button" role="tab" aria-selected={tab === "blocks"} onClick={() => setTab("blocks")}>{t("Blocks")}</button>
        <button type="button" role="tab" aria-selected={tab === "sections"} onClick={() => setTab("sections")}>{t("My sections")}{library && library.sections.length > 0 && <span className="ed-count" data-no-translate>{library.sections.length}</span>}</button>
        <button type="button" role="tab" aria-selected={tab === "pages"} onClick={() => setTab("pages")} title={t("Blocks of your other pages")}>{t("Other pages")}</button>
      </div>
      <input className="field" placeholder={tab === "blocks" ? t("Search blocks") : tab === "sections" ? t("Search sections") : t("Search this page's blocks")} aria-label={t("Search")} value={q} onChange={(e) => setQ(e.target.value)} autoFocus={!panel} />
      {panel && <p className="ed-hint">{t("Drag onto the page or into Structure, or click to add below the selected block.")}</p>}

      {tab === "blocks" && (
        <>
          {groups.map((g) => (
            <section key={g.name}>
              <h3 className="ed-ins-head">{g.name}</h3>
              <div className="ed-picker-grid">
                {g.types.map((type) => (
                  <div key={type} className="ed-picker-item" {...act({ kind: "block", type })}>
                    <Icon name={BLOCK_ICON[type]} size={18} />
                    <span>{BLOCKS[type].label}</span>
                  </div>
                ))}
              </div>
            </section>
          ))}
          {!groups.length && <p className="ed-ins-empty">{t("No block matches your search.")}</p>}
        </>
      )}

      {tab === "sections" && (
        !library ? <p className="ed-ins-empty">{t("Loading…")}</p> : (
          <>
            <div className="ed-field">
              <span className="ed-label">{t("Insert as")}</span>
              <div className="ed-seg" role="radiogroup" aria-label={t("Insert as")}>
                <button type="button" role="radio" aria-checked={!synced} onClick={() => setSynced(false)}><Icon name="copy" size={14} />{t("A copy")}</button>
                <button type="button" role="radio" aria-checked={synced} onClick={() => setSynced(true)}><Icon name="sync" size={14} />{t("Synced")}</button>
              </div>
              <small className="ed-hint">{synced ? t("Synced: edit the section once and every page that uses it changes.") : t("A copy: blocks of this page, changed here only.")}</small>
            </div>
            <ul className="ed-sec-grid">
              {sections.map((s) => {
                const n = sectionBlocks(s, true).length;
                return (
                  <li key={s.id} className="ed-sec-card">
                    <div className="ed-sec-main" aria-label={s.name} {...act({ kind: "section", section: s, synced })}>
                      <Thumb src={`/${locale}/admin/preview-blocks?section=${encodeURIComponent(s.id)}&draft=1`} />
                      <span className="ed-sec-name" data-no-translate>{s.name}</span>
                      <small className="ed-sec-meta">
                        <span data-no-translate>{n}</span> <span>{n === 1 ? t("block") : t("blocks")}</span>
                        {s.usedOn.length > 0 && <> · <span>{t("synced on")}</span> <span data-no-translate>{s.usedOn.length}</span> <span>{s.usedOn.length === 1 ? t("page") : t("pages")}</span></>}
                        {s.draft && <> · <span className="ed-sec-draft">{t("unpublished changes")}</span></>}
                      </small>
                    </div>
                    {(onRename || onDelete) && (
                      <div className="ed-sec-actions">
                        {onRename && <button type="button" className="ed-icon" title={t("Rename")} aria-label={`${t("Rename")}: ${s.name}`} onClick={() => onRename(s)}><Icon name="edit" size={15} /></button>}
                        {onDelete && <button type="button" className="ed-icon ed-danger" title={t("Delete")} aria-label={`${t("Delete")}: ${s.name}`} onClick={() => onDelete(s)}><Icon name="trash" size={15} /></button>}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            {!library.sections.length && (
              <div className="ed-ins-empty">
                <Icon name="sections" size={28} />
                <p>{t("No sections yet. Select a block on the page and choose “Save as a section” in its toolbar: it appears here, ready for any page.")}</p>
              </div>
            )}
            {!!library.sections.length && !sections.length && <p className="ed-ins-empty">{inColumn ? t("No section fits a column.") : t("No section matches your search.")}</p>}
          </>
        )
      )}

      {tab === "pages" && (
        !pages || !others.length ? <p className="ed-ins-empty">{pages ? t("No other page has blocks yet.") : t("Loading…")}</p> : (
          <>
            <label className="ed-field">
              <span className="ed-label">{t("Page")}</span>
              <select className="field" value={source?.id ?? ""} onChange={(e) => setFrom(e.target.value)}>
                {others.map((p) => <option key={p.id} value={p.id}>{tx(p.title, locale) || t("Home")} (/{p.slug})</option>)}
              </select>
            </label>
            <ul className="ed-sec-grid">
              {source && sourceBlocks.map((b) => (
                <li key={b.id} className="ed-sec-card">
                  <div className="ed-sec-main" {...act({ kind: "page-block", block: b, pageId: source.id })}>
                    <Thumb src={`/${locale}/admin/preview-blocks?page=${encodeURIComponent(source.id)}&block=${encodeURIComponent(b.id)}`} />
                    <span className="ed-sec-name"><Icon name={BLOCK_ICON[b.type] ?? "page"} size={14} /> {BLOCKS[b.type]?.label ?? b.type}</span>
                    <small className="ed-sec-meta" data-no-translate>{blockSummary(b, locale, names)}</small>
                  </div>
                </li>
              ))}
            </ul>
            {source && !sourceBlocks.length && <p className="ed-ins-empty">{t("No block of this page matches.")}</p>}
          </>
        )
      )}
    </div>
  );

  if (panel) return body;
  return <Modal title={inColumn ? t("Add to the column") : t("Add")} onClose={() => onClose?.()} wide>{body}</Modal>;
}

/**
 * A small live picture of a section or block: the preview page in a frame without scripts, scaled down. The
 * frame is of this origin, so its height is read once it has loaded and the picture is as tall as the content
 * (within limits).
 */
function Thumb({ src }: { src: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  const [h, setH] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const scale = w / 1280;
  const height = w ? (h ? Math.max(48, Math.min(h * scale, w * 0.75)) : w * 0.5625) : undefined;
  return (
    <div ref={box} className="ed-thumb" aria-hidden="true" style={height ? { height } : undefined}>
      {w > 0 && (
        <iframe
          src={src}
          loading="lazy"
          tabIndex={-1}
          sandbox="allow-same-origin"
          title=""
          style={{ transform: `scale(${scale})` }}
          onLoad={(e) => {
            try {
              const root = e.currentTarget.contentDocument?.querySelector("[data-ep-preview]");
              const ch = root ? Math.ceil(root.getBoundingClientRect().height) : 0;
              if (ch > 0) setH(ch);
            } catch { /* not readable: keep the default size */ }
          }}
        />
      )}
    </div>
  );
}
