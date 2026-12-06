"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon, type AdminIconName } from "@/components/admin/AdminIcon";

/**
 * Runs inside the editor canvas (/[lang]/admin/canvas/[id], loaded in the editor's frame). It makes the page
 * selectable and editable and talks to the editor with postMessage (same origin only):
 *
 *   canvas → editor  ep-ready, ep-select {blockId}, ep-edit {blockId, field, locale, value}, ep-op {op, blockId},
 *                    ep-add-in-column {parentId, column}, ep-key {key: undo|redo}, ep-scroll {y},
 *                    ep-drop {target} (4.0: something from the editor's Add panel was dropped on the page)
 *   editor → canvas  ep-select {blockId}, ep-style {blockId, css}, ep-text {blockId, field, value, rich},
 *                    ep-scroll-to {y}, ep-i18n {labels, tools, say, rtl}, ep-zoom {scale},
 *                    ep-drag {nestable} / ep-drag-end (a drag from the Add panel started / ended)
 *
 * Dragging from the Add panel: while the pointer is over the page a blue line shows where the block or section
 * will go (between the page's blocks, or into a column when it fits one); near the top or bottom edge the page
 * scrolls. The drop itself only tells the editor where: the editor knows what is being dragged.
 *
 * Click selects a block (the innermost one, inside columns too); its toolbar stays until something else is
 * selected and works with the keyboard. Text is edited in place: Enter or leaving the field keeps the change,
 * Escape puts the original back. Links and forms do nothing here, so the canvas never navigates away.
 */
type Op = "up" | "down" | "duplicate" | "add" | "save" | "settings" | "delete";
const TOOLS: { op: Op; icon: AdminIconName; label: string; danger?: boolean }[] = [
  { op: "up", icon: "arrow-up", label: "Move up" },
  { op: "down", icon: "arrow-down", label: "Move down" },
  { op: "duplicate", icon: "copy", label: "Duplicate" },
  { op: "add", icon: "add", label: "Add a block below" },
  { op: "save", icon: "section-save", label: "Save as a section" },
  { op: "settings", icon: "settings", label: "Block settings" },
  { op: "delete", icon: "trash", label: "Delete", danger: true },
];
/** What the editor's Add panel puts on a drag (the item itself stays in the editor). */
export const DRAG_TYPE = "application/x-edgepress-insert";
type DropTarget = { anchorId: string; side: "before" | "after" } | { parentId: string; column: number; index?: number } | { at: "start" | "end" };
const CANVAS_CSS = `
[data-ep-canvas]>header{pointer-events:none}
[data-ep-block-id]{position:relative;cursor:default}
[data-ep-block-id]:hover{outline:1px dashed rgba(15,108,189,.55);outline-offset:-1px}
[data-ep-block-id][data-ep-selected]{outline:2px solid #0f6cbd!important;outline-offset:-2px}
[data-ep-f]{border-radius:3px;cursor:text}
[data-ep-f]:hover{background:rgba(15,108,189,.06)}
[data-ep-f]:focus{outline:2px solid #0f6cbd;outline-offset:3px;background:rgba(15,108,189,.06)}
[data-ep-empty-col]{cursor:pointer}
[data-ep-empty-col]:hover{border-color:#0f6cbd;color:#0f6cbd}
.ep-tb{position:absolute;z-index:2147482000;display:flex;align-items:center;gap:2px;padding:3px;background:#fff;border:1px solid #d1d1d1;border-radius:6px;box-shadow:0 4px 14px rgba(0,0,0,.16);font:500 12px/1 "Segoe UI",Tahoma,system-ui,sans-serif;color:#242424}
.ep-tb-name{padding:0 8px 0 6px;color:#424242;white-space:nowrap;max-width:180px;overflow:hidden;text-overflow:ellipsis}
.ep-tb button{display:grid;place-items:center;width:28px;height:28px;border:0;border-radius:4px;background:none;color:inherit;cursor:pointer}
.ep-tb button:hover{background:#f0f0f0}
.ep-tb button:focus-visible{outline:2px solid #0f6cbd;outline-offset:1px}
.ep-tb button[data-danger]{color:#c50f1f}
.ep-tb-sep{width:1px;height:18px;background:#e0e0e0;margin:0 2px}
.ep-synced{position:relative}
.ep-synced::after{content:"";position:absolute;inset:0;pointer-events:none;box-shadow:inset 0 0 0 1px rgba(124,58,237,.35)}
.ep-synced-tag{position:absolute;z-index:3;top:6px;inset-inline-start:6px;transform:scale(var(--ep-unzoom,1));transform-origin:0 0;display:inline-flex;align-items:center;gap:5px;max-width:70%;padding:3px 8px;border-radius:999px;background:#7c3aed;color:#fff;font:600 11px/1.3 "Segoe UI",Tahoma,system-ui,sans-serif;pointer-events:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
[dir=rtl] .ep-synced-tag{transform-origin:100% 0}
.ep-synced-tag i{font-style:normal;font-weight:500;padding-inline-start:6px;border-inline-start:1px solid rgba(255,255,255,.5)}
.ep-drop-line{position:absolute;z-index:2147482500;height:4px;margin-top:-2px;border-radius:2px;background:#0f6cbd;box-shadow:0 0 0 2px rgba(255,255,255,.9);pointer-events:none}
.ep-drop-line::before{content:"";position:absolute;top:-4px;inset-inline-start:-6px;width:12px;height:12px;border-radius:50%;background:#0f6cbd}
[data-ep-drop-col]{outline:2px dashed #0f6cbd!important;outline-offset:-2px;background:rgba(15,108,189,.06)}
`;

export function CanvasBridge({ locale, labels, editable }: { locale: string; labels: Record<string, string>; editable: boolean }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [box, setBox] = useState<{ top: number; left: number; width: number } | null>(null);
  // The editor shows the canvas scaled down (a 1440 px page in a narrower pane); the toolbar is scaled back up
  // so its buttons keep their real size.
  const [zoom, setZoom] = useState(1);
  // The editor sends the toolbar's words in the admin's language (the canvas itself has no translator).
  const [words, setWords] = useState<{ labels?: Record<string, string>; tools?: Record<string, string>; say?: Record<string, string>; rtl?: boolean }>({});
  // Canvas labels keep their real size while the editor shows the page scaled down.
  useEffect(() => { document.documentElement.style.setProperty("--ep-unzoom", String(1 / zoom)); }, [zoom]);
  // Fixed canvas notes (synced sections) in the admin's language.
  useEffect(() => {
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("[data-ep-say]"))) {
      const text = words.say?.[el.dataset.epSay ?? ""];
      if (text) el.textContent = text;
    }
  }, [words]);
  const selectedRef = useRef<string | null>(null);
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const post = useCallback((msg: Record<string, unknown>) => window.parent?.postMessage({ source: "edgepress", ...msg }, origin), [origin]);
  const blockEl = (id: string | null) => (id ? document.querySelector<HTMLElement>(`[data-ep-block-id="${CSS_escape(id)}"]`) : null);

  const select = useCallback((id: string | null, from: "canvas" | "editor") => {
    if (selectedRef.current === id) return;
    blockEl(selectedRef.current)?.removeAttribute("data-ep-selected");
    selectedRef.current = id;
    setSelected(id);
    const el = blockEl(id);
    el?.setAttribute("data-ep-selected", "");
    if (from === "editor" && el) {
      const r = el.getBoundingClientRect();
      if (r.top < 0 || r.top > window.innerHeight - 60) el.scrollIntoView({ block: "center", behavior: "smooth" });
    }
    if (from === "canvas") post({ type: "ep-select", blockId: id });
  }, [post]);

  // Toolbar position follows the selected block (scroll, resize, images loading).
  const place = useCallback(() => {
    const el = blockEl(selectedRef.current);
    if (!el) return setBox(null);
    const r = el.getBoundingClientRect();
    const top = Math.max(r.top, 8) + window.scrollY + 6;
    setBox({ top: Math.min(top, r.bottom + window.scrollY - 36), left: r.left + window.scrollX, width: r.width });
  }, []);
  useLayoutEffect(() => { place(); }, [selected, place]);
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(place);
      const now = Date.now();
      if (now - last > 150) { last = now; post({ type: "ep-scroll", y: window.scrollY }); }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    const ro = new ResizeObserver(onScroll);
    ro.observe(document.body);
    return () => { window.removeEventListener("scroll", onScroll); window.removeEventListener("resize", onScroll); ro.disconnect(); cancelAnimationFrame(raf); };
  }, [place, post]);

  useEffect(() => {
    const style = document.createElement("style");
    style.textContent = CANVAS_CSS;
    document.head.appendChild(style);

    // Text in place.
    const fields = editable ? Array.from(document.querySelectorAll<HTMLElement>("[data-ep-f]")) : [];
    const original = new WeakMap<HTMLElement, string>();
    const cancelled = new WeakSet<HTMLElement>();
    const value = (el: HTMLElement) => (el.dataset.epRich === "1" ? el.innerHTML : (el.innerText ?? "").replace(/\u00a0/g, " ").trim());
    const onFocus = (e: FocusEvent) => { const el = e.target as HTMLElement; original.set(el, el.innerHTML); cancelled.delete(el); };
    const onBlur = (e: FocusEvent) => {
      const el = e.target as HTMLElement;
      if (cancelled.has(el)) { cancelled.delete(el); return; }
      if (original.get(el) === el.innerHTML) return; // unchanged
      post({ type: "ep-edit", blockId: el.dataset.epB, field: el.dataset.epF, locale, value: value(el) });
    };
    const onFieldKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        el.innerHTML = original.get(el) ?? el.innerHTML;
        cancelled.add(el);
        el.blur();
      } else if (e.key === "Enter" && !e.shiftKey && el.dataset.epRich !== "1") {
        e.preventDefault();
        el.blur();
      }
    };
    for (const el of fields) {
      el.setAttribute("contenteditable", "true");
      el.setAttribute("spellcheck", "true");
      el.addEventListener("focus", onFocus);
      el.addEventListener("blur", onBlur);
      el.addEventListener("keydown", onFieldKey);
    }

    // Selection, inert links and forms.
    const onClick = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest(".ep-tb")) return;
      const link = t.closest("a");
      if (link) e.preventDefault();
      const empty = t.closest<HTMLElement>("[data-ep-empty-col]");
      if (empty && editable) {
        const col = empty.closest<HTMLElement>("[data-ep-col]");
        post({ type: "ep-add-in-column", parentId: col?.dataset.epParent, column: Number(col?.dataset.epCol ?? 0) });
        return;
      }
      const block = t.closest<HTMLElement>("[data-ep-block-id]");
      if (editable) select(block?.dataset.epBlockId ?? null, "canvas");
    };
    const onSubmit = (e: Event) => e.preventDefault();
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); post({ type: "ep-key", key: e.shiftKey ? "redo" : "undo" }); return; }
      if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); post({ type: "ep-key", key: "redo" }); return; }
      const id = selectedRef.current;
      if (!id || !editable) return;
      if (e.key === "Escape") { select(null, "canvas"); return; }
      if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); post({ type: "ep-op", op: "delete", blockId: id }); return; }
      if (mod && e.key.toLowerCase() === "d") { e.preventDefault(); post({ type: "ep-op", op: "duplicate", blockId: id }); return; }
      if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); post({ type: "ep-op", op: e.key === "ArrowUp" ? "up" : "down", blockId: id }); }
    };
    document.addEventListener("click", onClick, true);
    document.addEventListener("submit", onSubmit, true);
    document.addEventListener("keydown", onKey);

    // 4.0: drops from the editor's Add panel.
    let fitsColumn = false;
    let target: DropTarget | null = null;
    const line = document.createElement("div");
    line.className = "ep-drop-line";
    line.setAttribute("data-ep-ui", "");
    const clearDrop = () => {
      line.remove();
      target = null;
      for (const el of Array.from(document.querySelectorAll("[data-ep-drop-col]"))) el.removeAttribute("data-ep-drop-col");
    };
    const showLine = (r: DOMRect, y: number) => {
      line.style.top = `${y + window.scrollY}px`;
      line.style.left = `${r.left + window.scrollX}px`;
      line.style.width = `${r.width}px`;
      if (!line.isConnected) document.body.appendChild(line);
    };
    /** The place under the pointer: between the page's blocks, or in a column (when the item fits one). */
    const dropAt = (x: number, y: number): DropTarget | null => {
      for (const el of Array.from(document.querySelectorAll("[data-ep-drop-col]"))) el.removeAttribute("data-ep-drop-col");
      const under = document.elementFromPoint(x, y) as HTMLElement | null;
      const col = fitsColumn ? under?.closest<HTMLElement>("[data-ep-col]") : null;
      if (col) {
        const parentId = col.dataset.epParent ?? "", column = Number(col.dataset.epCol ?? 0);
        const items = Array.from(col.querySelectorAll<HTMLElement>(":scope > [data-ep-block-id]"));
        if (!items.length) { line.remove(); col.setAttribute("data-ep-drop-col", ""); return { parentId, column, index: 0 }; }
        const next = items.find((it) => { const r = it.getBoundingClientRect(); return y < r.top + r.height / 2; });
        const ref = next ?? items[items.length - 1];
        const r = ref.getBoundingClientRect();
        showLine(r, next ? r.top : r.bottom);
        return { anchorId: ref.dataset.epBlockId!, side: next ? "before" : "after" };
      }
      const top = Array.from(document.querySelectorAll<HTMLElement>("main > [data-ep-block-id]"));
      if (!top.length) {
        const main = document.querySelector("main");
        if (main) { const r = main.getBoundingClientRect(); showLine(r, r.top + 24); }
        return { at: "end" };
      }
      const next = top.find((it) => { const r = it.getBoundingClientRect(); return y < r.top + r.height / 2; });
      const ref = next ?? top[top.length - 1];
      const r = ref.getBoundingClientRect();
      showLine(r, next ? r.top : r.bottom);
      return { anchorId: ref.dataset.epBlockId!, side: next ? "before" : "after" };
    };
    const ours = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes(DRAG_TYPE);
    const onDragOver = (e: DragEvent) => {
      if (!editable || !ours(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      target = dropAt(e.clientX, e.clientY);
      // Near the top or bottom edge, the page scrolls so any place can be reached.
      if (e.clientY < 70) window.scrollBy(0, -24);
      else if (e.clientY > window.innerHeight - 70) window.scrollBy(0, 24);
    };
    const onDragLeave = (e: DragEvent) => { if (!e.relatedTarget) clearDrop(); };
    const onDrop = (e: DragEvent) => {
      if (!editable || !ours(e)) return;
      e.preventDefault();
      const where = target ?? dropAt(e.clientX, e.clientY);
      clearDrop();
      if (where) post({ type: "ep-drop", target: where });
    };
    document.addEventListener("dragover", onDragOver);
    document.addEventListener("dragleave", onDragLeave);
    document.addEventListener("drop", onDrop);

    // From the editor.
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== window.parent) return;
      const m = e.data as { source?: string; type?: string; blockId?: string | null; css?: string; field?: string; value?: string; rich?: boolean; y?: number };
      if (m?.source !== "edgepress") return;
      if (m.type === "ep-select") select(m.blockId ?? null, "editor");
      else if (m.type === "ep-i18n") setWords(m as typeof words);
      else if (m.type === "ep-zoom" && typeof (m as { scale?: number }).scale === "number") setZoom(Math.max(0.2, Math.min(1, (m as { scale: number }).scale)));
      else if (m.type === "ep-scroll-to" && typeof m.y === "number") window.scrollTo(0, m.y);
      else if (m.type === "ep-drag") fitsColumn = !!(m as { nestable?: boolean }).nestable;
      else if (m.type === "ep-drag-end") clearDrop();
      else if (m.type === "ep-style" && m.blockId) {
        const el = blockEl(m.blockId);
        if (!el) return;
        let tag = el.querySelector<HTMLStyleElement>(":scope > style[data-ep-live]") ?? el.querySelector<HTMLStyleElement>(":scope > style");
        if (!tag) { tag = document.createElement("style"); el.prepend(tag); }
        tag.setAttribute("data-ep-live", "");
        tag.textContent = String(m.css ?? "");
        requestAnimationFrame(place);
      } else if (m.type === "ep-text" && m.blockId && m.field) {
        const el = document.querySelector<HTMLElement>(`[data-ep-b="${CSS_escape(m.blockId)}"][data-ep-f="${CSS_escape(m.field)}"]`);
        if (!el || el === document.activeElement) return;
        if (m.rich) el.innerHTML = String(m.value ?? ""); else el.innerText = String(m.value ?? "");
      }
    };
    window.addEventListener("message", onMessage);
    post({ type: "ep-ready", count: fields.length, y: window.scrollY });

    return () => {
      style.remove();
      for (const el of fields) {
        el.removeAttribute("contenteditable");
        el.removeEventListener("focus", onFocus);
        el.removeEventListener("blur", onBlur);
        el.removeEventListener("keydown", onFieldKey);
      }
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("submit", onSubmit, true);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("dragover", onDragOver);
      document.removeEventListener("dragleave", onDragLeave);
      document.removeEventListener("drop", onDrop);
      clearDrop();
      window.removeEventListener("message", onMessage);
    };
  }, [editable, locale, post, select, place]);

  if (!editable || !selected || !box) return null;
  const type = blockEl(selected)?.dataset.epType ?? "";
  const name = words.labels?.[type] ?? labels[type] ?? "Block";
  // A synced section is in the library already.
  const tools = TOOLS.filter((t) => !(t.op === "save" && type === "synced"));
  const width = (tools.length * 30 + 24 + 140) / zoom;
  const left = Math.max(8, Math.min(box.left + box.width - width - 8, window.innerWidth - width - 8));
  return createPortal(
    <div className="ep-tb" role="toolbar" aria-label={name} dir={words.rtl ? "rtl" : "ltr"} style={{ top: box.top, left, transform: zoom < 1 ? `scale(${1 / zoom})` : undefined, transformOrigin: "0 0" }} data-ep-ui="">
      <span className="ep-tb-name">{name}</span>
      <span className="ep-tb-sep" />
      {tools.map((t) => (
        <button key={t.op} type="button" title={words.tools?.[t.op] ?? t.label} aria-label={words.tools?.[t.op] ?? t.label} data-danger={t.danger ? "" : undefined} onClick={() => post({ type: "ep-op", op: t.op, blockId: selected })}>
          <Icon name={t.icon} size={16} />
        </button>
      ))}
    </div>,
    document.body,
  );
}

function CSS_escape(v: string): string {
  return typeof globalThis.CSS?.escape === "function" ? globalThis.CSS.escape(v) : v.replace(/["\\]/g, "\\$&");
}
