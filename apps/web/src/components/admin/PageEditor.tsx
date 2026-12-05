"use client";

import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AdminLangContext, translate as translateUi } from "./i18n";
import Link from "next/link";
import { Icon, type AdminIconName } from "./AdminIcon";
import { Modal, useAdminUI } from "./ui";
import { Canvas, type CanvasHandle, type CanvasMessage } from "./editor/Canvas";
import { Layers } from "./editor/Layers";
import { Inserter, itemFitsColumn, type InsertItem, type Library, type SectionItem } from "./editor/Inserter";
import { SaveSectionDialog, SyncedPanel } from "./editor/SectionPanels";
import { BlockProperties, PageSettings } from "./editor/Properties";
import { BLOCKS, newBlock, type Block, type Page } from "@/lib/cms-types";
import { cloneBlock, duplicateBlock, findBlock, moveBlock, moveToColumn, placeBlocks, removeBlock, reorderBlock, replaceBlock, updateBlock, NESTABLE, type DropTarget } from "@edgepress/core/block-tree";
import { sectionBlocks, syncedRefs } from "@edgepress/core/sections";
import { blockStyleCss, type Device } from "@edgepress/core/block-style";
import type { Locale } from "@/i18n/config";

export type EditorMeta = {
  rev: number;
  live: boolean;
  hasDraft: boolean;
  review?: Page["review"];
  stagedBy?: string;
  stagedAt?: string;
  canUndoPublish?: boolean;
};
type SaveState = "idle" | "saving" | "error" | "conflict";
type Picker = { after: string | null } | { parentId: string; column: number };

const uid = () => Math.random().toString(36).slice(2, 10);
/** Marks interface text built in code, so the admin catalog (and its translations) includes it. */
const t = (s: string) => s;
/** The content the editor saves (a working copy holds exactly these fields). */
const content = (p: Page) => ({ title: p.title, description: p.description, slug: p.slug, blocks: p.blocks, mode: p.mode ?? "blocks", rawHtml: p.rawHtml ?? "", rawHtmlI18n: p.rawHtmlI18n ?? {}, hideChrome: !!p.hideChrome, htmlForms: !!p.htmlForms, htmlScripts: !!p.htmlScripts, seo: p.seo ?? {}, ab: p.ab ?? { headlines: [] }, publishAt: p.publishAt ?? null });
const serialize = (p: Page) => JSON.stringify(content(p));
const who = (by?: string) => (!by || by === "super" ? "the owner" : by);

/** The section library with the pages that use each section (4.0). */
async function fetchLibrary(): Promise<Library | null> {
  const r = await fetch("/api/admin/sections").catch(() => null);
  if (!r?.ok) return null;
  const d = await r.json().catch(() => null);
  return d ? { sections: d.sections ?? [], mayPublish: !!d.mayPublish } : null;
}

/** Sets a localized text field ("title" or "items.0.title") of a block from an on-canvas edit. */
function setField(block: Block, field: string, locale: string, value: string): Block {
  const data = structuredClone(block.data) as Record<string, unknown>;
  const setLoc = (target: Record<string, unknown>, key: string) => {
    const cur = target[key];
    target[key] = cur && typeof cur === "object" && !Array.isArray(cur) ? { ...(cur as Record<string, string>), [locale]: value } : { en: "", fr: "", [locale]: value };
  };
  const parts = field.split(".");
  if (parts.length === 1) setLoc(data, parts[0]);
  else if (parts.length === 3) {
    const arr = data[parts[0]] as Record<string, unknown>[] | undefined;
    const item = Array.isArray(arr) ? arr[Number(parts[1])] : undefined;
    if (item) setLoc(item, parts[2]);
  }
  return { ...block, data };
}

/**
 * 3.7 page editor: Structure | Canvas | Properties.
 *
 * Everything you change is saved by itself as a working copy (a second after you stop); visitors keep seeing the
 * live page until you press Publish. The canvas shows the working copy with the site's header, footer and
 * theme, at desktop, tablet or mobile width. Undo/redo cover every change (Ctrl+Z, Ctrl+Shift+Z). If someone
 * else saves the page while you edit, nothing is overwritten: you choose whose version to keep.
 */
export function PageEditor({ initial, meta: initialMeta, uiLocale, contentLocales = ["en", "fr"], staleLocales = [], isOwner = true, designDraft = false }: {
  initial: Page;
  meta: EditorMeta;
  uiLocale: Locale;
  contentLocales?: string[];
  staleLocales?: string[];
  isOwner?: boolean;
  /** Show the page with the drafted design (Appearance), e.g. right after building it from a mockup. */
  designDraft?: boolean;
}) {
  const ui = useAdminUI();
  const [page, setPage] = useState<Page>({ mode: "blocks", ...initial });
  const [meta, setMeta] = useState<EditorMeta>(initialMeta);
  const [saved, setSaved] = useState(() => serialize({ mode: "blocks", ...initial }));
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [selected, setSelected] = useState<string | null>(null);
  const [device, setDevice] = useState<Device>("desktop");
  // On a phone or tablet, start with the width that fits the screen (a 1440 px page at 25% is unreadable).
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const w = window.innerWidth;
      if (w < 600) setDevice("mobile");
      else if (w < 1024) setDevice("tablet");
    });
    return () => cancelAnimationFrame(id);
  }, []);
  const [locale, setLocale] = useState<Locale>((contentLocales[0] ?? "en") as Locale);
  const [tab, setTab] = useState<"layers" | "canvas" | "props">("canvas");
  const [picker, setPicker] = useState<Picker | null>(null);
  const [menu, setMenu] = useState(false);
  const [conflict, setConflict] = useState<{ page: Page; meta: EditorMeta } | null>(null);
  const [history, setHistory] = useState<{ id: string; at: string; title: string }[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // 4.0: the Add panel, the section library and synced sections being edited.
  const [leftTab, setLeftTab] = useState<"structure" | "add">("structure");
  const [addOpened, setAddOpened] = useState(false);
  const [library, setLibrary] = useState<Library | null>(null);
  const [allPages, setAllPages] = useState<Page[] | null>(null);
  const [saveAsSection, setSaveAsSection] = useState<Block | null>(null);
  const [sectionWork, setSectionWork] = useState<Record<string, Block[]>>({});
  const [sectionSaving, setSectionSaving] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const libraryRef = useRef(library);
  useLayoutEffect(() => { libraryRef.current = library; });
  const sectionWorkRef = useRef<Record<string, Block[]>>({});
  const sectionTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const drag = useRef<{ item: InsertItem; ended?: number } | null>(null);
  const canvas = useRef<CanvasHandle>(null);
  const canvasDirty = useRef(false);
  const hist = useRef<{ past: Page[]; future: Page[]; key?: string; at: number }>({ past: [], future: [], at: 0 });
  const pageRef = useRef(page);
  const metaRef = useRef(meta);
  useLayoutEffect(() => { pageRef.current = page; metaRef.current = meta; });
  const [steps, setSteps] = useState({ past: 0, future: 0 });
  const syncSteps = () => setSteps({ past: hist.current.past.length, future: hist.current.future.length });
  const dirty = serialize(page) !== saved;
  const isHtml = page.mode === "html";
  const selectedBlock = selected ? findBlock(page.blocks, selected)?.block ?? null : null;

  /** Every edit goes through here: one undo step per edit (typing in one field within a second is one step). */
  const change = useCallback((next: Page | ((p: Page) => Page), opts: { key?: string; canvas?: boolean } = {}) => {
    const cur = pageRef.current;
    const value = typeof next === "function" ? next(cur) : next;
    if (value === cur) return;
    const h = hist.current;
    const now = Date.now();
    if (!(opts.key && h.key === opts.key && now - h.at < 1000)) h.past = [...h.past.slice(-99), cur];
    h.key = opts.key;
    h.at = now;
    h.future = [];
    if (opts.canvas !== false) canvasDirty.current = true;
    pageRef.current = value;
    setPage(value);
    syncSteps();
  }, []);
  const undo = useCallback(() => {
    const h = hist.current;
    const prev = h.past.pop();
    if (!prev) return;
    h.future.push(pageRef.current);
    h.key = undefined;
    canvasDirty.current = true;
    pageRef.current = prev;
    setPage(prev);
    syncSteps();
  }, []);
  const redo = useCallback(() => {
    const h = hist.current;
    const next = h.future.pop();
    if (!next) return;
    h.past.push(pageRef.current);
    h.key = undefined;
    canvasDirty.current = true;
    pageRef.current = next;
    setPage(next);
    syncSteps();
  }, []);
  const setBlocks = useCallback((fn: (b: Block[]) => Block[], opts?: { key?: string; canvas?: boolean }) => change((p) => ({ ...p, blocks: fn(p.blocks) }), opts), [change]);

  // ── Saving ────────────────────────────────────────────
  // 4.1: saves go one at a time, in order (an autosave can never cross a Publish, Discard or Unpublish), each with
  // the revision the previous one returned. Unpublish sends the unsaved changes too, so none is left behind.
  const sendNow = useCallback(async (intent: "draft" | "publish" | "discard" | "unpublish", force: boolean) => {
    const snap = pageRef.current;
    const res = await fetch(`/api/admin/pages/${snap.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ intent, base: force ? undefined : metaRef.current.rev, ...(intent === "discard" ? {} : content(snap)) }),
    });
    const d = await res.json().catch(() => ({}));
    if (res.status === 409 && d.conflict) {
      setConflict({ page: d.page, meta: { rev: d.rev, live: d.live, hasDraft: d.hasDraft, review: d.review, stagedBy: d.stagedBy, stagedAt: d.stagedAt } });
      setSaveState("conflict");
      return null;
    }
    if (!res.ok) { setSaveState("error"); ui.toast(d.error || "Could not save", "error"); return null; }
    const m: EditorMeta = { rev: d.rev, live: d.live, hasDraft: d.hasDraft, review: d.review, stagedBy: d.stagedBy, stagedAt: d.stagedAt, canUndoPublish: d.canUndoPublish };
    metaRef.current = m;
    setMeta(m);
    setSaveState("idle");
    if (d.slugChanged) ui.toast(`That address was taken: the page is at /${d.slugChanged.used}`, "error");
    return { snap, page: d.page as Page, live: !!d.live, pendingApproval: !!d.pendingApproval };
  }, [ui]);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const send = useCallback((intent: "draft" | "publish" | "discard" | "unpublish", force = false) => {
    const run = () => sendNow(intent, force);
    const p = queue.current.then(run, run);
    queue.current = p.catch(() => {});
    return p;
  }, [sendNow]);

  const saveDraft = useCallback(async () => {
    setSaveState("saving");
    const r = await send("draft");
    if (!r) return;
    setSaved(serialize(r.snap));
    if (canvasDirty.current) { canvasDirty.current = false; canvas.current?.refresh(); }
  }, [send]);

  // Autosave a second after the last change; retry after an error. Never while Publish, Discard or Unpublish runs.
  useEffect(() => {
    if (!dirty || busy || saveState === "saving" || saveState === "conflict") return;
    const t = setTimeout(saveDraft, saveState === "error" ? 5000 : 1000);
    return () => clearTimeout(t);
  }, [dirty, busy, saveState, saveDraft, page]);

  // Leaving with unsaved changes.
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  async function publish() {
    // 4.0: synced sections on this page with unpublished changes can go live with it. 4.1: only once the page itself
    // is live: a page that fails to publish (or waits for approval) never takes its sections public before it.
    const refs = syncedRefs(pageRef.current.blocks);
    const changed = (library?.sections ?? []).filter((x) => refs.includes(x.id) && (x.draft || sectionWorkRef.current[x.id]));
    let also = false;
    if (changed.length && library?.mayPublish) {
      for (const x of changed) if (!(await flushSection(x.id))) return;
      also = await ui.confirm({
        title: "Publish the synced sections too?",
        message: "This page uses synced sections with unpublished changes. Publishing them changes every page that uses them.",
        confirmLabel: "Publish page and sections", cancelLabel: "Only this page",
      });
    }
    setBusy("publish");
    try {
      const r = await send("publish");
      if (!r) return;
      setSaved(serialize(r.snap));
      if (also && r.live && !r.pendingApproval) {
        for (const x of changed) {
          const res = await fetch(`/api/admin/sections/${encodeURIComponent(x.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ publish: true }) });
          const d = await res.json().catch(() => ({}));
          if (res.ok) applySection(d.section);
          else { ui.toast(`${t("The page is published, but a synced section could not be: it keeps its unpublished changes.")} ${d.error ?? ""}`.trim(), "error"); return; }
        }
      }
      ui.toast(isOwner ? "Published: visitors see this version now" : "Sent to the owner for approval", "success");
    } finally { setBusy(null); }
  }
  async function discard() {
    if (!(await ui.confirm({ title: "Discard unpublished changes?", message: "The page goes back to the version visitors see. Your changes are removed (the version history keeps earlier published versions).", confirmLabel: "Discard changes", danger: true }))) return;
    setBusy("discard");
    try {
      const r = await send("discard");
      if (!r) return;
      const live = { mode: "blocks" as const, ...r.page };
      hist.current = { past: [], future: [], at: 0 };
      syncSteps();
      pageRef.current = live;
      setPage(live);
      setSaved(serialize(live));
      canvas.current?.refresh();
      ui.toast("Changes discarded", "success");
    } finally { setBusy(null); }
  }
  async function unpublish() {
    setMenu(false);
    if (!(await ui.confirm({ title: "Take this page offline?", message: "Visitors will get a 404 until you publish it again. Your content is kept as a draft.", confirmLabel: "Unpublish", danger: true }))) return;
    setBusy("unpublish");
    try {
      const r = await send("unpublish");
      if (r) { setSaved(serialize(r.snap)); ui.toast("Unpublished: the page is a draft now", "success"); }
    } finally { setBusy(null); }
  }
  async function undoPublish() {
    setMenu(false);
    if (!(await ui.confirm({ title: "Undo the last publish?", message: "The page goes back to the version that was live before. The current version stays in the history.", confirmLabel: "Undo publish" }))) return;
    const res = await fetch(`/api/admin/pages/${page.id}/review`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "rollback" }) });
    if (res.ok) { ui.toast("Previous version restored", "success"); window.location.reload(); }
    else ui.toast((await res.json().catch(() => ({}))).error || "Couldn't undo", "error");
  }
  function resolveConflict(keep: "theirs" | "mine") {
    if (!conflict) return;
    if (keep === "theirs") {
      const theirs = { mode: "blocks" as const, ...conflict.page };
      pageRef.current = theirs;
      setPage(theirs);
      setSaved(serialize(theirs));
      metaRef.current = conflict.meta;
      setMeta(conflict.meta);
      hist.current = { past: [], future: [], at: 0 };
      syncSteps();
      canvas.current?.refresh();
      setSaveState("idle");
    } else {
      // Mine: save over theirs, from their revision.
      metaRef.current = { ...metaRef.current, rev: conflict.meta.rev };
      setMeta((m) => ({ ...m, rev: conflict.meta.rev }));
      setSaveState("idle");
    }
    setConflict(null);
  }

  // ── Canvas ────────────────────────────────────────────
  const select = useCallback((id: string | null, from: "canvas" | "panel") => {
    setSelected(id);
    if (from === "panel") canvas.current?.post({ type: "ep-select", blockId: id });
  }, []);

  const op = useCallback((name: string, id: string) => {
    if (name === "up" || name === "down") setBlocks((b) => moveBlock(b, id, name === "up" ? -1 : 1));
    else if (name === "duplicate") {
      let created: string | null = null;
      setBlocks((b) => { const r = duplicateBlock(b, id, uid); created = r.id; return r.blocks; });
      if (created) setSelected(created);
    } else if (name === "delete") { setBlocks((b) => removeBlock(b, id)); setSelected(null); }
    else if (name === "add") setPicker({ after: id });
    else if (name === "settings") { setSelected(id); setTab("props"); }
    else if (name === "save") { const b = findBlock(pageRef.current.blocks, id)?.block; if (b && b.type !== "synced") setSaveAsSection(b); }
  }, [setBlocks]);

  // ── 4.0 Add: blocks, library sections, blocks of other pages ──
  const loadLibrary = useCallback(async () => {
    const lib = await fetchLibrary();
    if (lib) setLibrary(lib);
  }, []);
  const loadPages = useCallback(async () => {
    const r = await fetch("/api/admin/pages");
    const d = r.ok ? await r.json().catch(() => null) : null;
    setAllPages(d?.pages ?? []);
  }, []);
  const onLoad = useCallback((what: "library" | "pages") => { void (what === "library" ? loadLibrary() : loadPages()); }, [loadLibrary, loadPages]);
  // A page with synced sections needs the library for their panel and for Publish.
  const usesSynced = syncedRefs(initial.blocks ?? []).length > 0;
  useEffect(() => {
    if (!usesSynced) return;
    let live = true;
    void fetchLibrary().then((lib) => { if (live && lib) setLibrary(lib); });
    return () => { live = false; };
  }, [usesSynced]);
  const applySection = useCallback((sec: SectionItem) => setLibrary((lib) => (lib ? { ...lib, sections: lib.sections.some((x) => x.id === sec.id) ? lib.sections.map((x) => (x.id === sec.id ? sec : x)) : [...lib.sections, sec] } : lib)), []);

  /** The blocks an item puts on the page (new ids: a copy is a copy). */
  const blocksFor = (item: InsertItem): Block[] => {
    if (item.kind === "block") return [newBlock(item.type)];
    if (item.kind === "page-block") return [cloneBlock(item.block, uid)];
    if (item.synced) return [{ id: uid(), type: "synced", data: { ref: item.section.id } }];
    return sectionBlocks(item.section, true).map((b) => cloneBlock(b, uid));
  };
  const insertItem = useCallback((item: InsertItem, target: DropTarget) => {
    const add = blocksFor(item);
    if (!add.length) return;
    const fits = itemFitsColumn(item);
    setBlocks((b) => {
      // Something that does not fit a column goes next to the columns instead.
      let to = target;
      if (!fits && "parentId" in to) to = { anchorId: to.parentId, side: "after" };
      else if (!fits && "anchorId" in to) { const at = findBlock(b, to.anchorId); if (at?.parentId) to = { anchorId: at.parentId, side: to.side }; }
      return placeBlocks(b, add, to);
    });
    setSelected(add[0].id);
  }, [setBlocks]);
  /** Where a click in the Add panel puts things: below the selected block, or at the end. */
  const here = (): DropTarget => (selected ? { anchorId: selected, side: "after" } : { at: "end" });
  const onDrag = useCallback((item: InsertItem | null) => {
    if (item) {
      drag.current = { item };
      setDragging(true);
      canvas.current?.post({ type: "ep-drag", nestable: itemFitsColumn(item) });
    } else {
      if (drag.current) drag.current.ended = Date.now();
      setDragging(false);
      canvas.current?.post({ type: "ep-drag-end" });
    }
  }, []);
  /** A drop on the canvas or in Structure (the canvas reports it after the drag has ended in this window). */
  const dropItem = useCallback((target: DropTarget) => {
    const d = drag.current;
    if (!d || (d.ended && Date.now() - d.ended > 3000)) return;
    drag.current = null;
    setDragging(false);
    canvas.current?.post({ type: "ep-drag-end" });
    insertItem(d.item, target);
  }, [insertItem]);

  /** Saves a synced section's working copy (what the canvas shows; visitors see it once it is published). */
  const flushSection = useCallback(async (ref: string) => {
    clearTimeout(sectionTimers.current[ref]);
    const blocks = sectionWorkRef.current[ref];
    if (!blocks) return true;
    setSectionSaving(ref);
    try {
      const res = await fetch(`/api/admin/sections/${encodeURIComponent(ref)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ draft: blocks }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { ui.toast(d.error || t("The section could not be saved"), "error"); return false; }
      applySection(d.section);
      if (sectionWorkRef.current[ref] === blocks) {
        const rest = { ...sectionWorkRef.current };
        delete rest[ref];
        sectionWorkRef.current = rest;
        setSectionWork(rest);
      }
      canvas.current?.refresh();
      return true;
    } finally { setSectionSaving(null); }
  }, [ui, applySection]);
  /** A change to a synced section: shown at once, saved as its working copy shortly after. */
  const editSection = useCallback((ref: string, blocks: Block[]) => {
    sectionWorkRef.current = { ...sectionWorkRef.current, [ref]: blocks };
    setSectionWork(sectionWorkRef.current);
    clearTimeout(sectionTimers.current[ref]);
    sectionTimers.current[ref] = setTimeout(() => void flushSection(ref), 800);
  }, [flushSection]);
  const onCanvas = useCallback((m: CanvasMessage) => {
    if (m.type === "ep-select") { setSelected(m.blockId ?? null); return; }
    if (m.type === "ep-edit" && m.blockId && m.field) {
      const loc = m.locale || locale;
      // 4.0: text of a synced section, edited in place: it changes the section (everywhere it is used).
      if (!findBlock(pageRef.current.blocks, m.blockId)) {
        const lib = libraryRef.current;
        for (const ref of syncedRefs(pageRef.current.blocks)) {
          const sec = lib?.sections.find((x) => x.id === ref);
          const blocks = sectionWorkRef.current[ref] ?? (sec ? sectionBlocks(sec, true) : []);
          if (findBlock(blocks, m.blockId)) { editSection(ref, updateBlock(blocks, m.blockId, (blk) => setField(blk, m.field!, loc, String(m.value ?? "")))); break; }
        }
        return;
      }
      // Shown on the canvas already: no refresh needed for this one.
      setBlocks((b) => updateBlock(b, m.blockId!, (blk) => setField(blk, m.field!, loc, String(m.value ?? ""))), { key: `text:${m.blockId}:${m.field}`, canvas: false });
      return;
    }
    if (m.type === "ep-op" && m.op && m.blockId) { op(m.op, m.blockId); return; }
    if (m.type === "ep-add-in-column" && m.parentId) { setPicker({ parentId: m.parentId, column: Number(m.column ?? 0) }); return; }
    if (m.type === "ep-drop" && m.target && typeof m.target === "object") { dropItem(m.target as DropTarget); return; }
    if (m.type === "ep-key") { if (m.key === "undo") undo(); else if (m.key === "redo") redo(); }
  }, [locale, op, setBlocks, undo, redo, dropItem, editSection]);

  const adminLang = useContext(AdminLangContext);
  const onReady = useCallback(() => {
    const tr = (s: string) => translateUi(adminLang, s);
    canvas.current?.post({
      type: "ep-i18n",
      rtl: adminLang === "fa",
      labels: Object.fromEntries(Object.entries(BLOCKS).map(([k, v]) => [k, tr(v.label)])),
      tools: { up: tr(t("Move up")), down: tr(t("Move down")), duplicate: tr(t("Duplicate")), add: tr(t("Add a block below")), save: tr(t("Save as a section")), settings: tr(t("Block settings")), delete: tr(t("Delete")) },
      say: { syncedDraft: tr(t("unpublished changes")), syncedMissing: tr(t("This synced section was deleted from the library. Select it to remove it.")) },
    });
    if (selected) canvas.current?.post({ type: "ep-select", blockId: selected });
  }, [selected, adminLang]);

  const selectedRef = selectedBlock?.type === "synced" ? String(selectedBlock.data.ref ?? "") : "";
  const needLibrary = !!selectedRef && !library;
  useEffect(() => {
    if (!needLibrary) return;
    let live = true;
    void fetchLibrary().then((lib) => { if (live && lib) setLibrary(lib); });
    return () => { live = false; };
  }, [needLibrary]);

  // Keyboard: undo/redo and save, outside text fields.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); if (dirty) void saveDraft(); return; }
      if (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dirty, saveDraft, undo, redo]);

  // ── 4.0 Synced sections ─────────────────────────────
  const syncedNames = useMemo(() => Object.fromEntries((library?.sections ?? []).map((x) => [x.id, x.name])), [library]);
  const sectionOf = (ref: string) => library?.sections.find((x) => x.id === ref);
  const workOf = (ref: string): Block[] => sectionWork[ref] ?? (sectionOf(ref) ? sectionBlocks(sectionOf(ref)!, true) : []);
  async function sectionAction(ref: string, action: "publish" | "discard") {
    const sec = sectionOf(ref);
    if (!sec) return;
    const others = sec.usedOn.filter((p) => p.id !== page.id).length;
    if (action === "publish") {
      if (!(await flushSection(ref))) return;
      if (!(await ui.confirm({ title: "Publish the synced section?", message: others ? t("Visitors see the change on every page that uses it.") : t("Visitors see the change wherever the section is used."), confirmLabel: "Publish section" }))) return;
    } else {
      if (!(await ui.confirm({ title: "Discard the changes to this section?", message: "The section goes back to its published version, on every page.", confirmLabel: "Discard changes", danger: true }))) return;
      clearTimeout(sectionTimers.current[ref]);
      const rest = { ...sectionWorkRef.current };
      delete rest[ref];
      sectionWorkRef.current = rest;
      setSectionWork(rest);
    }
    const res = await fetch(`/api/admin/sections/${encodeURIComponent(ref)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(action === "publish" ? { publish: true } : { discard: true }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { ui.toast(d.error || t("That did not work"), "error"); return; }
    applySection(d.section);
    canvas.current?.refresh();
    ui.toast(action === "publish" ? t("Section published") : t("Section changes discarded"), "success");
  }
  async function renameSection(sec: SectionItem) {
    const name = await ui.prompt({ title: "Rename the section", label: "Name", defaultValue: sec.name, confirmLabel: "Rename", validate: (v) => (v.trim() ? null : "Give the section a name") });
    if (!name || name.trim() === sec.name) return;
    const res = await fetch(`/api/admin/sections/${encodeURIComponent(sec.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: name.trim() }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { ui.toast(d.error || t("The section could not be renamed"), "error"); return; }
    applySection(d.section);
    if (syncedRefs(pageRef.current.blocks).includes(sec.id)) canvas.current?.refresh();
  }
  async function deleteSection(sec: SectionItem) {
    const n = sec.usedOn.length;
    if (!(await ui.confirm({
      title: "Delete this section?",
      message: n ? t("Pages that use it synced keep it as blocks of their own, so visitors see no change.") : t("It is removed from My sections. Pages with copies of it keep them."),
      confirmLabel: "Delete section", danger: true,
    }))) return;
    const usedHere = syncedRefs(pageRef.current.blocks).includes(sec.id);
    if (usedHere && serialize(pageRef.current) !== saved) await saveDraft();
    const res = await fetch(`/api/admin/sections/${encodeURIComponent(sec.id)}`, { method: "DELETE" });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { ui.toast(d.error || t("The section could not be deleted"), "error"); return; }
    setLibrary((lib) => (lib ? { ...lib, sections: lib.sections.filter((x) => x.id !== sec.id) } : lib));
    if (usedHere) await reloadPage();
    ui.toast("Section deleted", "success");
  }
  /** The stored page replaces the editor's copy (after the server changed it, e.g. a deleted synced section). */
  async function reloadPage() {
    const r = await fetch(`/api/admin/pages/${page.id}`);
    const d = await r.json().catch(() => null);
    if (!r.ok || !d?.page) return;
    const fresh = { mode: "blocks" as const, ...d.page };
    const m: EditorMeta = { rev: d.rev, live: d.live, hasDraft: d.hasDraft, review: d.review, stagedBy: d.stagedBy, stagedAt: d.stagedAt, canUndoPublish: d.canUndoPublish };
    pageRef.current = fresh;
    setPage(fresh);
    setSaved(serialize(fresh));
    metaRef.current = m;
    setMeta(m);
    hist.current = { past: [], future: [], at: 0 };
    syncSteps();
    setSelected(null);
    canvas.current?.refresh();
  }
  /** The synced section becomes blocks of this page (a copy of what the canvas shows). */
  function detach(block: Block) {
    const ref = String(block.data.ref ?? "");
    const at = findBlock(pageRef.current.blocks, block.id);
    let copies = workOf(ref).map((b) => cloneBlock(b, uid));
    if (at?.parentId) copies = copies.filter((b) => NESTABLE.has(b.type) && b.type !== "columns");
    if (!copies.length) return;
    if (block.style && !copies[0].style) copies[0] = { ...copies[0], style: block.style };
    setBlocks((b) => replaceBlock(b, block.id, copies));
    setSelected(copies[0].id);
    ui.toast(t("Detached: these blocks belong to this page now"), "success");
  }

  // ── Menu actions ─────────────────────────────────────
  async function translate(to: string) {
    setMenu(false);
    if (!(await ui.confirm({ title: `Translate into ${to.toUpperCase()}?`, message: `AI fills the ${to.toUpperCase()} version from your ${locale.toUpperCase()} text. Your ${locale.toUpperCase()} text is not changed, and the translation is a draft until you publish.`, confirmLabel: "Translate" }))) return;
    if (dirty) await saveDraft();
    ui.toast(`Translating into ${to.toUpperCase()}…`);
    const res = await fetch("/api/admin/ai/translate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pageId: page.id, from: locale, to }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { ui.toast(d.error || "Translation failed", "error"); return; }
    const next = { mode: "blocks" as const, ...d.page };
    pageRef.current = next;
    setPage(next);
    setSaved(serialize(next));
    setMeta((m) => ({ ...m, rev: d.rev, hasDraft: d.hasDraft }));
    metaRef.current = { ...metaRef.current, rev: d.rev, hasDraft: d.hasDraft };
    setLocale(to as Locale);
    // 4.0: synced sections were translated as their working copies: show them.
    if (d.sections) { await loadLibrary(); canvas.current?.refresh(); }
    ui.toast("Translation added as a draft", "success");
  }
  async function openHistory() {
    setMenu(false);
    setHistory([]);
    const res = await fetch(`/api/admin/pages/${page.id}/revisions`);
    if (res.ok) setHistory((await res.json()).revisions);
  }
  async function restore(revisionId: string) {
    if (!(await ui.confirm({ title: "Bring back this version?", message: "It becomes your working copy. Visitors see it only after you publish.", confirmLabel: "Bring back" }))) return;
    if (dirty) await saveDraft();
    const res = await fetch(`/api/admin/pages/${page.id}/revisions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ revisionId }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { ui.toast(d.error || "Restore failed", "error"); return; }
    change({ mode: "blocks", ...d.page }, {});
    setSaved(serialize({ mode: "blocks", ...d.page }));
    setMeta((m) => ({ ...m, rev: d.rev, hasDraft: d.hasDraft }));
    metaRef.current = { ...metaRef.current, rev: d.rev, hasDraft: d.hasDraft };
    canvas.current?.refresh();
    setHistory(null);
    ui.toast("Version restored as your working copy", "success");
  }
  async function shareLink() {
    setMenu(false);
    if (dirty) await saveDraft();
    const r = await fetch(`/api/admin/pages/${page.id}/preview-link`);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return ui.toast(d.error || "Couldn't create the link", "error");
    const url = `${window.location.origin}/${locale}/${String(d.path).replace(/^\//, "")}`;
    await navigator.clipboard?.writeText(url);
    ui.toast("Preview link copied: anyone with it can see this version for 7 days", "success");
  }

  // ── Status ───────────────────────────────────────────
  const pending = meta.review?.state === "requested";
  const unpublished = meta.live && (meta.hasDraft || dirty);
  const status = pending ? { tone: "warn", text: meta.live ? t("Changes waiting for approval") : t("Waiting for approval") }
    : !meta.live ? { tone: "draft", text: page.publishAt ? t("Draft · scheduled") : t("Draft · not published") }
    : unpublished ? { tone: "warn", text: t("Live · unpublished changes") } : { tone: "ok", text: t("Live") };
  const saveText = saveState === "saving" ? t("Saving…") : saveState === "error" ? t("Not saved, retrying") : saveState === "conflict" ? t("Not saved: changed elsewhere") : dirty ? t("Editing…") : meta.live && !meta.hasDraft ? t("Up to date") : t("Draft saved");
  const canPublishNow = !meta.live || unpublished || pending || dirty;
  const canvasSrc = useMemo(() => `/${locale}/admin/canvas/${page.id}${designDraft ? "?design=draft" : ""}`, [locale, page.id, designDraft]);
  const others = contentLocales.filter((l) => l !== locale);
  const publicPath = `/${locale}/${page.slug}`;

  // Style edits show on the canvas at once (and are exact after the save).
  const setStyle = (id: string, style: Block["style"]) => {
    setBlocks((b) => updateBlock(b, id, (blk) => ({ ...blk, style })), { key: `style:${id}`, canvas: false });
    canvas.current?.post({ type: "ep-style", blockId: id, css: blockStyleCss({ id, style }, true) });
  };

  const DEVICES: { id: Device; icon: AdminIconName; label: string }[] = [
    { id: "desktop", icon: "desktop", label: "Desktop (1440 px)" },
    { id: "tablet", icon: "tablet", label: "Tablet (768 px)" },
    { id: "mobile", icon: "mobile", label: "Mobile (390 px)" },
  ];

  return (
    <div className="ed" data-tab={tab} data-html={isHtml ? "" : undefined}>
      <style dangerouslySetInnerHTML={{ __html: "body>header,body>footer{display:none!important}" }} />
      <header className="ed-bar">
        <div className="ed-bar-start">
          <Link href={`/${uiLocale}/admin`} className="ed-icon" title="Back to the admin" aria-label="Back to the admin"><Icon name="arrow-left" size={18} /></Link>
          <div className="ed-title">
            <b data-no-translate>{page.title[locale] || page.title.en || page.slug || "Home"}</b>
            <span className="ed-status" data-tone={status.tone} title={page.publishAt && !meta.live ? new Date(page.publishAt).toLocaleString() : undefined}>{status.text}</span>
          </div>
          <span className="ed-save" aria-live="polite">{saveText}</span>
        </div>
        <div className="ed-bar-mid">
          <div className="ed-seg ed-devices" role="radiogroup" aria-label="Preview width">
            {DEVICES.map((d) => (
              <button key={d.id} type="button" role="radio" aria-checked={device === d.id} title={d.label} onClick={() => setDevice(d.id)}>
                <Icon name={d.icon} size={16} /><span className="sr-only">{d.label}</span>
              </button>
            ))}
          </div>
          <button type="button" className="ed-icon" onClick={undo} disabled={!steps.past} title="Undo (Ctrl+Z)" aria-label="Undo"><Icon name="undo" size={18} /></button>
          <button type="button" className="ed-icon" onClick={redo} disabled={!steps.future} title="Redo (Ctrl+Shift+Z)" aria-label="Redo"><Icon name="redo" size={18} /></button>
          {contentLocales.length > 1 && (
            <div className="ed-seg" role="radiogroup" aria-label="Content language">
              {contentLocales.map((l) => (
                <button key={l} type="button" role="radio" aria-checked={locale === l} onClick={() => setLocale(l as Locale)} title={staleLocales.includes(l) ? "Translation may be out of date" : undefined}>
                  {l.toUpperCase()}{staleLocales.includes(l) && <i className="ed-dot" aria-label="out of date" />}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="ed-bar-end">
          <div className="ed-menu">
            <button type="button" className="btn-secondary" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((v) => !v)}>More<Icon name="chevron-down" size={14} /></button>
            {menu && (
              <div className="ed-menu-pop" role="menu" onMouseLeave={() => setMenu(false)}>
                <a role="menuitem" href={meta.live ? `${publicPath}${meta.hasDraft ? "?staged=1" : ""}` : publicPath} target="_blank" rel="noopener noreferrer"><Icon name="eye" size={16} /> Preview in a new tab</a>
                <button role="menuitem" type="button" onClick={shareLink}><Icon name="link" size={16} /> Copy a preview link</button>
                {meta.live && <a role="menuitem" href={publicPath} target="_blank" rel="noopener noreferrer"><Icon name="arrow-up-right" size={16} /> Open the live page</a>}
                <button role="menuitem" type="button" onClick={openHistory}><Icon name="history" size={16} /> Version history</button>
                {isOwner && others.map((l) => <button key={l} role="menuitem" type="button" onClick={() => translate(l)}><Icon name="sparkle" size={16} /> Translate into {l.toUpperCase()}</button>)}
                {isOwner && meta.canUndoPublish && <button role="menuitem" type="button" onClick={undoPublish}><Icon name="undo" size={16} /> Undo the last publish</button>}
                {isOwner && meta.live && <button role="menuitem" type="button" onClick={unpublish} className="ed-danger"><Icon name="eye-off" size={16} /> Unpublish</button>}
              </div>
            )}
          </div>
          {(meta.hasDraft || dirty) && (meta.live || pending) && <button type="button" className="btn-secondary" onClick={discard} disabled={!!busy}><Icon name="discard" size={16} />Discard</button>}
          <button type="button" className="btn-primary" onClick={publish} disabled={!!busy || !canPublishNow || saveState === "conflict"}>
            <Icon name="publish" size={16} />{busy === "publish" ? t("Publishing…") : isOwner ? (meta.live ? t("Publish changes") : t("Publish")) : t("Submit for approval")}
          </button>
        </div>
      </header>

      <nav className="ed-tabs" role="tablist" aria-label="Editor panes">
        <button type="button" role="tab" aria-selected={tab === "layers"} onClick={() => setTab("layers")}><Icon name={isHtml ? "code" : "layers"} size={16} />{isHtml ? t("Source") : t("Structure")}</button>
        <button type="button" role="tab" aria-selected={tab === "canvas"} onClick={() => setTab("canvas")}><Icon name="eye" size={16} />Canvas</button>
        {!isHtml && <button type="button" role="tab" aria-selected={tab === "props"} onClick={() => setTab("props")}><Icon name="settings" size={16} />Properties</button>}
      </nav>

      <div className="ed-body">
        <aside className="ed-left" aria-label={isHtml ? "Page source" : "Page structure"}>
          {isHtml ? (
            <PageSettings page={page} locale={locale} contentLocales={contentLocales} isOwner={isOwner} onPatch={(p, key) => change((cur) => ({ ...cur, ...p }), { key })} />
          ) : (
            <>
              <div className="ed-left-tabs" role="tablist" aria-label={t("Structure and Add")}>
                {/* While something from Add is dragged, pointing at Structure opens it, to drop between its rows. */}
                <button type="button" role="tab" aria-selected={leftTab === "structure"} onClick={() => setLeftTab("structure")} onDragEnter={() => { if (dragging) setLeftTab("structure"); }} onDragOver={(e) => { if (dragging) { e.preventDefault(); setLeftTab("structure"); } }}><Icon name="layers" size={16} />{t("Structure")}</button>
                <button type="button" role="tab" aria-selected={leftTab === "add"} onClick={() => { setLeftTab("add"); setAddOpened(true); }}><Icon name="add" size={16} />{t("Add")}</button>
              </div>
              <div hidden={leftTab !== "structure"}>
                <Layers
                  blocks={page.blocks}
                  selected={selected}
                  locale={locale}
                  dragging={dragging}
                  syncedNames={syncedNames}
                  onSelect={(id) => select(id, "panel")}
                  onReorder={(id, to) => setBlocks((b) => reorderBlock(b, id, to))}
                  onAdd={() => setPicker({ after: selected })}
                  onAddToColumn={(parentId, column) => setPicker({ parentId, column })}
                  onDropItem={dropItem}
                />
              </div>
              {/* Kept (hidden) while Structure shows, so a drag that started here goes on. */}
              {addOpened && (
                <div hidden={leftTab !== "add"}>
                  <Inserter variant="panel" locale={locale} pageId={page.id} library={library} pages={allPages} onLoad={onLoad} onInsert={(item) => insertItem(item, here())} onDrag={onDrag} onRename={renameSection} onDelete={deleteSection} />
                </div>
              )}
            </>
          )}
        </aside>
        <section className="ed-center" aria-label="Canvas">
          <Canvas ref={canvas} src={canvasSrc} device={device} onMessage={onCanvas} onReady={onReady} note={designDraft ? t("Shown with the design draft: publish it in Appearance") : undefined} mockup={page.mockup?.[device === "mobile" ? "mobile" : "desktop"] ?? page.mockup?.desktop ?? null} title={`Canvas: ${page.title[locale] || page.slug || "home"}`} />
        </section>
        {!isHtml && (
          <aside className="ed-right" aria-label="Properties">
            {selectedBlock?.type === "synced" ? (
              library ? (
                <SyncedPanel
                  key={selectedBlock.id}
                  block={selectedBlock}
                  section={sectionOf(selectedRef)}
                  blocks={workOf(selectedRef)}
                  pageId={page.id}
                  mayPublish={library.mayPublish}
                  saving={sectionSaving === selectedRef}
                  locale={locale}
                  device={device}
                  onEdit={(blocks) => editSection(selectedRef, blocks)}
                  onText={(blockId, field, value, rich) => canvas.current?.post({ type: "ep-text", blockId, field, value, rich })}
                  onPublish={() => void sectionAction(selectedRef, "publish")}
                  onDiscard={() => void sectionAction(selectedRef, "discard")}
                  onDetach={() => detach(selectedBlock)}
                  onRename={() => { const x = sectionOf(selectedRef); if (x) void renameSection(x); }}
                  onStyle={(s) => setStyle(selectedBlock.id, s)}
                  onClose={() => select(null, "panel")}
                />
              ) : <p className="ed-hint p-4">{t("Loading…")}</p>
            ) : selectedBlock ? (
              <BlockProperties
                onSaveSection={() => setSaveAsSection(selectedBlock)}
                key={selectedBlock.id}
                page={page}
                block={selectedBlock}
                locale={locale}
                device={device}
                onChange={(b) => setBlocks((blocks) => updateBlock(blocks, b.id, () => b), { key: `fields:${b.id}` })}
                onStyle={(s) => setStyle(selectedBlock.id, s)}
                onText={(field, value, rich) => canvas.current?.post({ type: "ep-text", blockId: selectedBlock.id, field, value, rich })}
                onMoveToColumn={(target) => setBlocks((b) => moveToColumn(b, selectedBlock.id, target))}
                onClose={() => select(null, "panel")}
                onRebuild={isOwner ? async () => {
                  if (dirty) await saveDraft();
                  setBusy("rebuild");
                  ui.toast("Rebuilding this section from the mockup…");
                  try {
                    const res = await fetch("/api/admin/ai/mockup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "section", pageId: page.id, blockId: selectedBlock.id, locale }) });
                    const d = await res.json().catch(() => ({}));
                    if (!res.ok) { ui.toast(d.error || "Could not rebuild the section", "error"); return; }
                    setBlocks((b) => updateBlock(b, selectedBlock.id, () => ({ ...d.block, id: selectedBlock.id })));
                    ui.toast("Section rebuilt", "success");
                  } finally { setBusy(null); }
                } : undefined}
              />
            ) : (
              <PageSettings page={page} locale={locale} contentLocales={contentLocales} isOwner={isOwner} onPatch={(p, key) => change((cur) => ({ ...cur, ...p }), { key })} />
            )}
          </aside>
        )}
      </div>

      {picker && (
        <Inserter
          variant="modal"
          inColumn={"parentId" in picker}
          locale={locale}
          pageId={page.id}
          library={library}
          pages={allPages}
          onLoad={onLoad}
          onInsert={(item) => {
            const p = picker;
            setPicker(null);
            insertItem(item, "parentId" in p ? { parentId: p.parentId, column: p.column } : (p.after ?? selected) ? { anchorId: (p.after ?? selected)!, side: "after" } : { at: "end" });
          }}
          onRename={renameSection}
          onDelete={deleteSection}
          onClose={() => setPicker(null)}
        />
      )}
      {saveAsSection && (
        <SaveSectionDialog
          block={saveAsSection}
          locale={locale}
          onClose={() => setSaveAsSection(null)}
          onSaved={(sec, synced) => {
            const b = saveAsSection;
            setSaveAsSection(null);
            setLibrary((lib) => (lib ? { ...lib, sections: [...lib.sections, sec] } : lib));
            if (synced) {
              // The block's own look went into the section with it.
              const sb: Block = { id: uid(), type: "synced", data: { ref: sec.id } };
              setBlocks((list) => replaceBlock(list, b.id, [sb]));
              setSelected(sb.id);
              if (!library) void loadLibrary();
            }
            ui.toast(synced ? t("Saved as a synced section") : t("Saved to My sections"), "success");
          }}
        />
      )}

      {conflict && (
        <Modal title="Someone else changed this page" onClose={() => undefined}>
          <p className="mb-4 text-sm text-ink-soft">
            {who(conflict.meta.stagedBy)} saved this page{conflict.meta.stagedAt ? ` at ${new Date(conflict.meta.stagedAt).toLocaleTimeString()}` : ""} while you were editing. Nothing was overwritten. Which version do you want to keep?
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => resolveConflict("theirs")}>Load their version</button>
            <button type="button" className="btn-primary" onClick={() => resolveConflict("mine")}>Keep mine (replace theirs)</button>
          </div>
        </Modal>
      )}

      {history !== null && (
        <Modal title="Version history" onClose={() => setHistory(null)}>
          {history.length === 0 ? (
            <p className="py-6 text-center text-sm text-ink-soft">No earlier versions yet. Each publish adds one.</p>
          ) : (
            <ul className="divide-y divide-line">
              {history.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ink">{new Date(r.at).toLocaleString()}</p>
                    <p className="truncate text-xs text-ink-soft" data-no-translate>{r.title}</p>
                  </div>
                  <button type="button" onClick={() => restore(r.id)} className="btn-secondary shrink-0 py-1.5 text-xs">Bring back</button>
                </li>
              ))}
            </ul>
          )}
        </Modal>
      )}
    </div>
  );
}
