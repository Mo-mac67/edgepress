"use client";

import { useState } from "react";
import { Icon } from "../AdminIcon";
import { BLOCK_ICON } from "./block-icons";
import { BlockFields } from "../BlockEditor";
import { CodeEditor } from "../CodeEditor";
import { MediaField } from "../MediaField";
import { useAdminUI } from "../ui";
import { StyleControls } from "./StyleControls";
import { blocksToHtml } from "@/lib/blocks-html";
import { BLOCKS, type Block, type Page } from "@/lib/cms-types";
import { columnsOf, findBlock, layoutCount, setColumnLayout } from "@edgepress/core/block-tree";
import type { BlockStyle, Device } from "@edgepress/core/block-style";
import type { Locale } from "@/i18n/config";

const t = (s: string) => s; // marks interface text for the admin catalog

/** ISO → the local-time string a datetime-local input expects. */
function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Properties of the selected block: Content and Style, plus where it sits when it is inside columns. */
export function BlockProperties({ page, block, locale, device, onChange, onStyle, onText, onMoveToColumn, onClose, onRebuild, onSaveSection }: {
  page: Page;
  block: Block;
  locale: Locale;
  device: Device;
  onChange: (b: Block, key?: string) => void;
  onStyle: (style: BlockStyle | undefined) => void;
  onText: (field: string, value: string, rich: boolean) => void;
  onMoveToColumn: (target: { parentId: string; column: number } | null) => void;
  onClose: () => void;
  onRebuild?: () => void;
  /** 4.0: save this block to the section library. */
  onSaveSection?: () => void;
}) {
  const [tab, setTab] = useState<"content" | "style">("content");
  const def = BLOCKS[block.type];
  const at = findBlock(page.blocks, block.id);
  const parent = at?.parentId ? findBlock(page.blocks, at.parentId)?.block : null;
  return (
    <div className="ed-props">
      <div className="ed-panel-head">
        <h2><Icon name={BLOCK_ICON[block.type]} size={16} /> {def.label}</h2>
        <span className="flex items-center">
          {onSaveSection && <button type="button" className="ed-icon" onClick={onSaveSection} title={t("Save as a section")} aria-label={t("Save as a section")}><Icon name="section-save" size={16} /></button>}
          <button type="button" className="ed-icon" onClick={onClose} title="Page settings" aria-label="Close block properties, show page settings"><Icon name="x" size={16} /></button>
        </span>
      </div>
      <div className="ed-tabs-inline" role="tablist" aria-label="Block properties">
        <button type="button" role="tab" aria-selected={tab === "content"} onClick={() => setTab("content")}>Content</button>
        <button type="button" role="tab" aria-selected={tab === "style"} onClick={() => setTab("style")}>Style</button>
      </div>
      {tab === "content" ? (
        <div className="ed-props-body">
          {block.type === "columns" ? (
            <ColumnsFields block={block} onChange={onChange} />
          ) : (
            <BlockFields block={block} locale={locale} onChange={(b) => onChange(b)} onText={onText} />
          )}
          {parent && (
            <div className="ed-field">
              <span className="ed-label">Position</span>
              <select
                className="field"
                value={String(at!.column)}
                onChange={(e) => onMoveToColumn(e.target.value === "out" ? null : { parentId: parent.id, column: Number(e.target.value) })}
              >
                {columnsOf(parent).map((_, i) => <option key={i} value={i}>{t("Column")} {i + 1}</option>)}
                <option value="out">Out of the columns (full width)</option>
              </select>
            </div>
          )}
          {onRebuild && page.mockup?.desktop && (
            <button type="button" className="btn-secondary w-full" onClick={onRebuild}><Icon name="mockup" size={16} /> Rebuild this section from the mockup</button>
          )}
        </div>
      ) : (
        <div className="ed-props-body">
          <StyleControls style={block.style} device={device} blockType={block.type} onChange={onStyle} />
        </div>
      )}
    </div>
  );
}

export function ColumnsFields({ block, onChange }: { block: Block; onChange: (b: Block, key?: string) => void }) {
  const def = BLOCKS.columns;
  const set = (key: string, v: string) => onChange(key === "layout" ? setColumnLayout(block, v) : { ...block, data: { ...block.data, [key]: v } });
  const n = columnsOf(block).length;
  return (
    <div className="space-y-3">
      {def.fields.map((f) => (
        <label key={f.key} className="block">
          <span className="mb-1 block text-sm font-medium text-ink">{f.label}</span>
          <select className="field" value={String(block.data[f.key] ?? f.options?.[0]?.value ?? "")} onChange={(e) => set(f.key, e.target.value)}>
            {f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
      ))}
      <p className="text-xs text-ink-soft">{n} column{n === 1 ? "" : "s"}. Add blocks to a column from Structure, or click an empty column on the canvas. Fewer columns move their blocks into the last one{layoutCount(String(block.data.layout)) < n ? "" : ""}.</p>
    </div>
  );
}

/** Page settings: shown when no block is selected (and always for HTML pages). */
export function PageSettings({ page, locale, contentLocales, onPatch, isOwner }: {
  page: Page;
  locale: Locale;
  contentLocales: string[];
  onPatch: (p: Partial<Page>, key?: string) => void;
  isOwner: boolean;
}) {
  const ui = useAdminUI();
  const isHtml = page.mode === "html";
  const perLocale = isHtml && Object.keys(page.rawHtmlI18n ?? {}).length > 0;
  const htmlFor = (loc: string) => (perLocale ? page.rawHtmlI18n?.[loc] ?? "" : page.rawHtml ?? "");
  const setHtmlFor = (loc: string, v: string) => (perLocale ? onPatch({ rawHtmlI18n: { ...page.rawHtmlI18n, [loc]: v } }, `html:${loc}`) : onPatch({ rawHtml: v }, "html"));
  return (
    <div className="ed-props">
      <div className="ed-panel-head"><h2><Icon name="settings" size={16} /> Page settings</h2></div>
      <div className="ed-props-body">
        <label className="ed-field">
          <span className="ed-label">Title ({locale.toUpperCase()})</span>
          <input className="field" value={page.title[locale] ?? ""} onChange={(e) => onPatch({ title: { ...page.title, [locale]: e.target.value } }, "title")} />
        </label>
        <label className="ed-field">
          <span className="ed-label">Address</span>
          <span className="ed-slug"><span>/{locale}/</span><input className="field" value={page.slug} disabled={page.system} placeholder="(home)" onChange={(e) => onPatch({ slug: e.target.value }, "slug")} /></span>
          {page.system && <small className="ed-hint">The address of this page cannot change.</small>}
        </label>
        <label className="ed-field">
          <span className="ed-label">Description for search engines ({locale.toUpperCase()})</span>
          <textarea className="field min-h-[64px]" value={page.description[locale] ?? ""} onChange={(e) => onPatch({ description: { ...page.description, [locale]: e.target.value } }, "description")} />
        </label>
        <label className="ed-field">
          <span className="ed-label">Page type</span>
          <select
            className="field"
            value={page.mode ?? "blocks"}
            onChange={(e) => {
              const mode = e.target.value as Page["mode"];
              if (mode === "html" && !(page.rawHtml ?? "").trim() && page.blocks.length > 0) {
                onPatch({ mode, rawHtml: blocksToHtml(page.blocks, locale) });
                ui.toast("Converted your blocks to editable HTML. Switch back any time: the blocks are kept.", "success");
              } else onPatch({ mode });
            }}
          >
            <option value="blocks">Blocks (visual editor)</option>
            <option value="html">Custom HTML</option>
          </select>
        </label>
        {page.status === "draft" && !isOwner && page.publishAt && <p className="ed-hint">Scheduled by the owner. Your changes are sent for approval.<br /><span data-no-translate>{new Date(page.publishAt).toLocaleString()}</span></p>}
        {page.status === "draft" && isOwner && (
          <label className="ed-field">
            <span className="ed-label">Publish automatically at (optional)</span>
            <input type="datetime-local" className="field" value={page.publishAt ? toLocalInput(page.publishAt) : ""} onChange={(e) => onPatch({ publishAt: e.target.value ? new Date(e.target.value).toISOString() : undefined })} />
            {page.publishAt && <small className="ed-hint">Scheduled: goes live {new Date(page.publishAt).toLocaleString()}</small>}
          </label>
        )}
        {isHtml && (
          <>
            <label className="ed-check"><input type="checkbox" checked={!!page.hideChrome} onChange={(e) => onPatch({ hideChrome: e.target.checked })} /><span>Standalone page (hide the site header and footer)</span></label>
            <label className="ed-check"><input type="checkbox" checked={!!page.htmlForms} onChange={(e) => onPatch({ htmlForms: e.target.checked })} /><span>Forms on this page may send (answers arrive in Forms)</span></label>
            {isOwner && <label className="ed-check"><input type="checkbox" checked={!!page.htmlScripts} onChange={(e) => onPatch({ htmlScripts: e.target.checked })} /><span>Run this page&apos;s own scripts, isolated from the site (for sliders and menus of an imported design)</span></label>}
            {contentLocales.length > 1 && (
              <label className="ed-check">
                <input type="checkbox" checked={perLocale} onChange={(e) => onPatch(e.target.checked ? { rawHtmlI18n: Object.fromEntries(contentLocales.map((l) => [l, page.rawHtml ?? ""])) } : { rawHtmlI18n: {} })} />
                <span>Different HTML per language{perLocale && <> (editing {locale.toUpperCase()})</>}</span>
              </label>
            )}
            <div className="ed-field">
              <span className="ed-label">HTML source{perLocale && ` (${locale.toUpperCase()})`}</span>
              <CodeEditor key={perLocale ? `html-${locale}` : "html-shared"} value={htmlFor(locale)} onChange={(v) => setHtmlFor(locale, v)} minHeight={420} ariaLabel="Page HTML source" placeholder="<!doctype html>… paste or write your HTML here" />
              <label className="btn-secondary mt-2 cursor-pointer text-xs">
                <Icon name="upload" size={14} /> Replace with a file
                <input type="file" accept=".html,.htm" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) setHtmlFor(locale, await f.text()); }} />
              </label>
              <small className="ed-hint">Full documents keep their own CSS and render isolated, with scripts switched off.</small>
            </div>
          </>
        )}
        {!isHtml && (
          <label className="ed-field">
            <span className="ed-label">A/B headline test</span>
            <textarea className="field min-h-[64px] text-sm" placeholder={"One headline per line (2 or more run a test)."} value={(page.ab?.headlines ?? []).join("\n")} onChange={(e) => onPatch({ ab: { headlines: e.target.value.split("\n").map((h) => h.trim()).filter(Boolean) } }, "ab")} />
            <small className="ed-hint">Replaces the first hero or header headline for each visitor at random. Results in the dashboard report.</small>
          </label>
        )}
        <details className="ed-details">
          <summary>Search and sharing</summary>
          <div className="ed-field"><span className="ed-label">Social share image</span><MediaField value={page.seo?.ogImage ?? ""} onChange={(v) => onPatch({ seo: { ...page.seo, ogImage: v } })} /></div>
          <label className="ed-field"><span className="ed-label">Keywords (comma-separated)</span><input className="field" value={page.seo?.keywords ?? ""} onChange={(e) => onPatch({ seo: { ...page.seo, keywords: e.target.value } }, "keywords")} /></label>
          <label className="ed-check"><input type="checkbox" checked={!!page.seo?.noindex} onChange={(e) => onPatch({ seo: { ...page.seo, noindex: e.target.checked } })} /><span>Hide from search engines (noindex)</span></label>
        </details>
        {!isOwner && <p className="ed-hint">Your changes are saved as a draft. Submit them for approval when they are ready.</p>}
      </div>
    </div>
  );
}
