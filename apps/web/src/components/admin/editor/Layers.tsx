"use client";

import { useId } from "react";
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Icon } from "../AdminIcon";
import { BLOCK_ICON } from "./block-icons";
import { BLOCKS, tx, type Block } from "@/lib/cms-types";
import { columnsOf } from "@edgepress/core/block-tree";

const t = (s: string) => s; // marks interface text for the admin catalog

/** A short text that tells blocks of the same type apart in the list. */
export function blockSummary(block: Block, locale: string): string {
  const d = block.data;
  for (const key of ["title", "eyebrow", "heading", "html", "caption", "text", "subtitle", "label"]) {
    const v = tx(d[key], locale).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (v) return v.slice(0, 60);
  }
  return "";
}

const hiddenOn = (b: Block) => [b.style?.hidden && "desktop", b.style?.tablet?.hidden && "tablet", b.style?.mobile?.hidden && "mobile"].filter(Boolean) as string[];

/**
 * The page's structure: every block in order, columns with their blocks indented. Select a row to select the
 * block on the canvas; drag rows (or use Alt+↑/↓ on the canvas) to reorder within the same list.
 */
export function Layers({ blocks, selected, locale, onSelect, onReorder, onAdd, onAddToColumn }: {
  blocks: Block[];
  selected: string | null;
  locale: string;
  onSelect: (id: string) => void;
  onReorder: (id: string, to: number) => void;
  onAdd: () => void;
  onAddToColumn: (parentId: string, column: number) => void;
}) {
  const baseId = useId();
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
            <LayerRow key={b.id} block={b} depth={depth} selected={selected === b.id} locale={locale} onSelect={onSelect}>
              {b.type === "columns" && (
                <ul className="ed-layers-cols" role="group">
                  {columnsOf(b).map((c, ci) => (
                    <li key={ci} className="ed-layers-col">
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
    <div className="ed-layers">
      <div className="ed-panel-head">
        <h2><Icon name="layers" size={16} /> Structure</h2>
        <button type="button" className="btn-primary ed-add" onClick={onAdd}><Icon name="add" size={16} /> Add block</button>
      </div>
      {blocks.length ? renderList(blocks, 0) : <p className="ed-layers-empty">No blocks yet. Add the first section.</p>}
    </div>
  );
}

function LayerRow({ block, depth, selected, locale, onSelect, children }: { block: Block; depth: number; selected: boolean; locale: string; onSelect: (id: string) => void; children?: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: block.id });
  const def = BLOCKS[block.type];
  const hidden = hiddenOn(block);
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={isDragging ? "ed-dragging" : undefined} role="treeitem" aria-selected={selected}>
      <div className={`ed-layer ${selected ? "is-selected" : ""}`} style={{ paddingInlineStart: 6 + depth * 4 }}>
        <button type="button" className="ed-grip" aria-label={`Drag ${def.label} to reorder`} {...attributes} {...listeners}><Icon name="grip" size={14} /></button>
        <button type="button" className="ed-layer-main" onClick={() => onSelect(block.id)} aria-current={selected ? "true" : undefined}>
          <Icon name={BLOCK_ICON[block.type] ?? "page"} size={16} />
          <span className="ed-layer-text">
            <b>{def.label}</b>
            <small data-no-translate>{blockSummary(block, locale)}</small>
          </span>
          {hidden.length > 0 && <span className="ed-layer-hidden" title={`Hidden on ${hidden.join(", ")}`}><Icon name="eye-off" size={14} /></span>}
        </button>
      </div>
      {children}
    </li>
  );
}
