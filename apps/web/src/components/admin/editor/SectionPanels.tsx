"use client";

import { useState } from "react";
import { Icon } from "../AdminIcon";
import { BLOCK_ICON } from "./block-icons";
import { blockSummary } from "./Layers";
import { BlockFields } from "../BlockEditor";
import { ColumnsFields } from "./Properties";
import { StyleControls } from "./StyleControls";
import { Modal } from "../ui";
import type { SectionItem } from "./Inserter";
import { BLOCKS, type Block } from "@/lib/cms-types";
import { allBlocks, columnsOf, updateBlock } from "@edgepress/core/block-tree";
import type { BlockStyle, Device } from "@edgepress/core/block-style";
import type { Locale } from "@/i18n/config";

const t = (s: string) => s; // marks interface text for the admin catalog

/**
 * "Save as a section": the selected block goes into the section library under a name. Kept as it is on this page,
 * or replaced by the synced section (so editing it here changes every page that uses it).
 */
export function SaveSectionDialog({ block, locale, onClose, onSaved }: { block: Block; locale: string; onClose: () => void; onSaved: (section: SectionItem, synced: boolean) => void }) {
  const [name, setName] = useState(() => (blockSummary(block, locale) || BLOCKS[block.type].label).slice(0, 60));
  const [synced, setSynced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    setError("");
    if (!name.trim()) { setError(t("Give the section a name")); return; }
    setBusy(true);
    try {
      const res = await fetch("/api/admin/sections", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: name.trim(), blocks: [block] }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { setError(d.error || t("The section could not be saved")); return; }
      onSaved(d.section, synced);
    } finally { setBusy(false); }
  }
  return (
    <Modal title={t("Save as a section")} onClose={onClose}>
      <p className="mb-3 text-sm text-ink-soft">{t("Sections are kept in My sections (Add panel), ready for any page.")}</p>
      <label className="block text-sm font-semibold">{t("Name")}
        <input className="field mt-1" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus onKeyDown={(e) => { if (e.key === "Enter") void save(); }} />
      </label>
      <div className="mt-4 grid gap-2" role="radiogroup" aria-label={t("On this page")}>
        <label className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 ${!synced ? "border-accent bg-accent/5" : "border-line"}`}>
          <input type="radio" name="sync" className="mt-1" checked={!synced} onChange={() => setSynced(false)} />
          <span><span className="flex items-center gap-1.5 font-semibold text-brand"><Icon name="copy" size={16} />{t("Keep this block as it is")}</span><span className="block text-xs text-ink-soft">{t("The library gets a copy. Pages you add it to get copies too.")}</span></span>
        </label>
        <label className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 ${synced ? "border-accent bg-accent/5" : "border-line"}`}>
          <input type="radio" name="sync" className="mt-1" checked={synced} onChange={() => setSynced(true)} />
          <span><span className="flex items-center gap-1.5 font-semibold text-brand"><Icon name="sync" size={16} />{t("Make it a synced section")}</span><span className="block text-xs text-ink-soft">{t("This block becomes the synced section: edit it once and every page that uses it changes.")}</span></span>
        </label>
      </div>
      {error && <p className="mt-3 text-sm font-semibold text-red-700" role="alert">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={onClose}>{t("Cancel")}</button>
        <button type="button" className="btn-primary" onClick={() => void save()} disabled={busy}><Icon name="section-save" size={16} />{busy ? t("Saving…") : t("Save section")}</button>
      </div>
    </Modal>
  );
}

/**
 * Properties of a synced section on the page. "Section": its content, changed everywhere it is used (a working
 * copy until published). "Style": the look of the part being edited (also everywhere). "This page": spacing and
 * device visibility here only, and Detach (turn it into blocks of this page).
 */
export function SyncedPanel({ block, section, blocks, pageId, mayPublish, saving, locale, device, onEdit, onText, onPublish, onDiscard, onDetach, onRename, onStyle, onClose }: {
  block: Block;
  section: SectionItem | undefined;
  /** The page being edited (left out of "Also used on"). */
  pageId: string;
  /** The section's blocks as being edited (its working copy). */
  blocks: Block[];
  mayPublish: boolean;
  saving: boolean;
  locale: Locale;
  device: Device;
  onEdit: (blocks: Block[]) => void;
  /** Shows typed text on the canvas at once (it is exact after the section is saved). */
  onText?: (blockId: string, field: string, value: string, rich: boolean) => void;
  onPublish: () => void;
  onDiscard: () => void;
  onDetach: () => void;
  onRename: () => void;
  onStyle: (style: BlockStyle | undefined) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<"section" | "style" | "page">("section");
  const parts = allBlocks(blocks);
  const [partId, setPartId] = useState<string>(() => blocks[0]?.id ?? "");
  const part = parts.find((b) => b.id === partId) ?? parts[0];
  const depth = (id: string) => (blocks.some((b) => b.id === id) ? 0 : 1);
  const setPart = (b: Block) => onEdit(updateBlock(blocks, b.id, () => b));
  const others = (section?.usedOn ?? []).filter((p) => p.id !== pageId);

  return (
    <div className="ed-props">
      <div className="ed-panel-head">
        <h2><Icon name="sync" size={16} /> {t("Synced section")}</h2>
        <button type="button" className="ed-icon" onClick={onClose} title={t("Page settings")} aria-label={t("Close block properties, show page settings")}><Icon name="x" size={16} /></button>
      </div>
      <div className="ed-tabs-inline" role="tablist" aria-label={t("Synced section")}>
        <button type="button" role="tab" aria-selected={tab === "section"} onClick={() => setTab("section")}>{t("Section")}</button>
        <button type="button" role="tab" aria-selected={tab === "style"} onClick={() => setTab("style")}>{t("Style")}</button>
        <button type="button" role="tab" aria-selected={tab === "page"} onClick={() => setTab("page")}>{t("This page")}</button>
      </div>
      <div className="ed-props-body">
        {!section ? (
          <div className="ed-synced-note" data-tone="warn">
            <p>{t("This synced section was deleted from the library. Remove it from the page (Delete in its toolbar).")}</p>
          </div>
        ) : (
          <>
            <div className="ed-synced-note">
              <div className="flex items-center justify-between gap-2">
                <b data-no-translate>{section.name}</b>
                <button type="button" className="ed-icon" title={t("Rename")} aria-label={t("Rename the section")} onClick={onRename}><Icon name="edit" size={15} /></button>
              </div>
              <p>{t("Changes here apply to every page that uses this section.")}</p>
              {others.length > 0
                ? <p className="ed-synced-pages"><span>{t("Also used on")}:</span> <span data-no-translate>{others.map((p) => `/${p.slug}`).join(", ")}</span></p>
                : <p className="ed-synced-pages">{t("Not used on other pages yet.")}</p>}
              <p className="ed-synced-state" aria-live="polite">
                {saving ? t("Saving the section…") : section.draft ? <span className="ed-sec-draft">{t("Unpublished changes: visitors still see the published section.")}</span> : t("Published: visitors see this version.")}
              </p>
              {section.draft && (
                <div className="flex flex-wrap gap-2">
                  {mayPublish ? <button type="button" className="btn-primary py-1.5 text-sm" onClick={onPublish} disabled={saving}><Icon name="publish" size={15} />{t("Publish section")}</button>
                    : <small className="ed-hint">{t("The owner publishes changes to synced sections.")}</small>}
                  <button type="button" className="btn-secondary py-1.5 text-sm" onClick={onDiscard} disabled={saving}><Icon name="discard" size={15} />{t("Discard changes")}</button>
                </div>
              )}
            </div>

            {tab === "section" && part && (
              <>
                {parts.length > 1 && (
                  <div className="ed-field">
                    <span className="ed-label">{t("Part to edit")}</span>
                    <ul className="ed-parts" role="listbox" aria-label={t("Part to edit")}>
                      {parts.map((b) => (
                        <li key={b.id}>
                          <button type="button" role="option" aria-selected={b.id === part.id} onClick={() => setPartId(b.id)} style={{ paddingInlineStart: 8 + depth(b.id) * 14 }}>
                            <Icon name={BLOCK_ICON[b.type] ?? "page"} size={15} />
                            <span><b>{BLOCKS[b.type]?.label ?? b.type}</b><small data-no-translate>{blockSummary(b, locale)}</small></span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {part.type === "columns"
                  ? <><ColumnsFields block={part} onChange={(b) => setPart(b)} /><p className="ed-hint">{t("The blocks inside the columns are listed above.")} ({columnsOf(part).reduce((n, c) => n + c.blocks.length, 0)})</p></>
                  : <BlockFields block={part} locale={locale} onChange={setPart} onText={(field, value, rich) => onText?.(part.id, field, value, rich)} />}
              </>
            )}
            {tab === "style" && part && (
              <>
                {parts.length > 1 && <p className="ed-hint">{t("Style of")}: <b>{BLOCKS[part.type]?.label}</b> <span data-no-translate>{blockSummary(part, locale) ? `· ${blockSummary(part, locale)}` : ""}</span></p>}
                <StyleControls style={part.style} device={device} blockType={part.type} onChange={(style) => setPart({ ...part, style })} />
              </>
            )}
          </>
        )}
        {tab === "page" && (
          <>
            <p className="ed-hint">{t("Spacing and visibility of the section on this page only.")}</p>
            <StyleControls style={block.style} device={device} blockType="synced" onChange={onStyle} />
            {section && (
              <>
                <hr className="ed-sep" />
                <button type="button" className="btn-secondary w-full" onClick={onDetach}><Icon name="unlink" size={16} />{t("Detach: make it blocks of this page")}</button>
                <small className="ed-hint">{t("This page gets its own copy; the section and the other pages stay as they are.")}</small>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
