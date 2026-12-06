"use client";

import { useId, useState } from "react";
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Icon } from "../AdminIcon";
import { BLOCK_ICON } from "./block-icons";
import { BLOCKS, tx, type Block } from "@/lib/cms-types";
import { columnsOf, type DropTarget } from "@edgepress/core/block-tree";
import { DRAG_TYPE } from "@/components/blocks/CanvasBridge";

const t = (s: string) => s; // marks interface text for the admin catalog

/** A short text that tells blocks of the same type apart in the list (a synced section: its name, when known). */
export function blockSummary(block: Block, locale: string, syncedNames?: Record<string, string>): string {
  const d = block.data;
  if (block.type === "synced") return syncedNames?.[String(d.ref ?? "")] ?? "";
  for (const key of ["title", "eyebrow", "heading", "html", "caption", "text", "subtitle", "label"]) {
    const v = tx(d[key], locale).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (v) return v.slice(0, 60);
  }
  return "";
}

const hiddenOn = (b: Block) => [b.style?.hidden && "desktop", b.style?.tablet?.hidden && "tablet", b.style?.mobile?.hidden && "mobile"].filter(Boolean) as string[];

/**
 * The page's structure: every block in order, columns with their blocks indented. Select a row to select the
 * block on the canvas; drag rows (or use Alt+↑/↓ on the canvas) to reorder within the same list. 4.0: blocks and
 * sections dragged from the Add panel drop here too (before or after a row, into a column, or at the end).
 */
export function Layers({ blocks, selected, locale, dragging = false, syncedNames, onSelect, onReorder, onAdd, onAddToColumn, onDropItem }: {
  blocks: Block[];
  /** Names of the library sections (synced blocks show them). */
  syncedNames?: Record<string, string>;
  selected: string | null;
  locale: string;
  /** Something from the Add panel is being dragged. */
  dragging?: boolean;
  onSelect: (id: string) => void;
  onReorder: (id: string, to: number) => void;
  onAdd: () => void;
  onAddToColumn: (parentId: string, column: number) => void;
  onDropItem?: (target: DropTarget) => void;
}) {
  const baseId = useId();
  const [hint, setHint] = useState<string | null>(null); // "id:before", "id:after", "col:parentId:n" or "end"
  const shown = dragging ? hint : null;
  const ours = (e: React.DragEvent) => !!onDropItem && Array.from(e.dataTransfer.types).includes(DRAG_TYPE);
  /** Drop handlers for a place in the list. */
  const zone = (key: (e: React.DragEvent) => string, target: (e: React.DragEvent) => DropTarget) => ({
    onDragOver: (e: React.DragEvent) => { if (!ours(e)) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "copy"; setHint(key(e)); },
    onDrop: (e: React.DragEvent) => { if (!ours(e)) return; e.preventDefault(); e.stopPropagation(); setHint(null); onDropItem!(target(e)); },
  });
  const sideOf = (e: React.DragEvent): "before" | "after" => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); return e.clientY < r.top + r.height / 2 ? "before" : "after"; };
  const rowZone = (id: string) => zone((e) => `${id}:${sideOf(e)}`, (e) => ({ anchorId: id, side: sideOf(e) }));
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const onDragEnd = (list: Block[]) => (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const to = list.findIndex((b) => b.id === e.over!.id);
    if (to >= 0) onReorder(String(e.active.id), to);
  };
  // Stable ids: dnd-kit's accessibility ids must match between the server render and the browser.
  const renderList = (list: Block[], depth: number, key = "root") => (
    <DndContext id={`${baseId}-${key}`} sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd(list)}>
      <SortableContext items={list.map((b) => b.id)} strategy={verticalListSortingStrategy}>
        <ul className="ed-layers-list" role={depth ? "group" : "tree"} aria-label={depth ? undefined : "Page structure"}>
          {list.map((b) => (
            <LayerRow key={b.id} block={b} depth={depth} selected={selected === b.id} locale={locale} syncedNames={syncedNames} onSelect={onSelect} drop={rowZone(b.id)} dropSide={shown?.startsWith(`${b.id}:`) ? shown.slice(b.id.length + 1) : undefined}>
              {b.type === "columns" && (
                <ul className="ed-layers-cols" role="group">
                  {columnsOf(b).map((c, ci) => (
                    <li key={ci} className="ed-layers-col" data-drop={shown === `col:${b.id}:${ci}` ? "into" : undefined} {...zone(() => `col:${b.id}:${ci}`, () => ({ parentId: b.id, column: ci }))}>
                      <div className="ed-layers-colhead">
                        <span><span>{t("Column")}</span> {ci + 1}</span>
                        <button type="button" className="ed-icon" title={`Add a block to column ${ci + 1}`} aria-label={`Add a block to column ${ci + 1}`} onClick={() => onAddToColumn(b.id, ci)}><Icon name="add" size={14} /></button>
                      </div>
                      {c.blocks.length ? renderList(c.blocks, depth + 1, `${b.id}-${ci}`) : <p className="ed-layers-empty">Empty</p>}
                    </li>
                  ))}
                </ul>
              )}
            </LayerRow>
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
  return (
    <div className="ed-layers" data-drop={shown === "end" ? "end" : undefined} {...zone(() => "end", () => ({ at: "end" }))} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHint(null); }}>
      <div className="ed-panel-head">
        <h2><Icon name="layers" size={16} /> Structure</h2>
        <button type="button" className="btn-primary ed-add" onClick={onAdd}><Icon name="add" size={16} /> Add block</button>
      </div>
      {blocks.length ? renderList(blocks, 0) : <p className="ed-layers-empty">No blocks yet. Add the first section.</p>}
    </div>
  );
}

function LayerRow({ block, depth, selected, locale, syncedNames, onSelect, drop, dropSide, children }: { block: Block; depth: number; selected: boolean; locale: string; syncedNames?: Record<string, string>; onSelect: (id: string) => void; drop: Pick<React.HTMLAttributes<HTMLDivElement>, "onDragOver" | "onDrop">; dropSide?: string; children?: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: block.id });
  const def = BLOCKS[block.type];
  const hidden = hiddenOn(block);
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={isDragging ? "ed-dragging" : undefined} role="treeitem" aria-selected={selected}>
      <div className={`ed-layer ${selected ? "is-selected" : ""}`} style={{ paddingInlineStart: 6 + depth * 4 }} data-drop={dropSide} {...drop}>
        <button type="button" className="ed-grip" aria-label={`Drag ${def.label} to reorder`} {...attributes} {...listeners}><Icon name="grip" size={14} /></button>
        <button type="button" className="ed-layer-main" onClick={() => onSelect(block.id)} aria-current={selected ? "true" : undefined}>
          <Icon name={BLOCK_ICON[block.type] ?? "page"} size={16} />
          <span className="ed-layer-text">
            <b>{def.label}</b>
            <small data-no-translate>{blockSummary(block, locale, syncedNames)}</small>
          </span>
          {hidden.length > 0 && <span className="ed-layer-hidden" title={`Hidden on ${hidden.join(", ")}`}><Icon name="eye-off" size={14} /></span>}
        </button>
      </div>
      {children}
    </li>
  );
}
