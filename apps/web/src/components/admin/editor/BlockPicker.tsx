"use client";

import { useMemo, useState } from "react";
import { Icon } from "../AdminIcon";
import { BLOCK_ICON } from "./block-icons";
import { Modal } from "../ui";
import { BLOCKS, BLOCK_ORDER, type BlockType } from "@/lib/cms-types";
import { NESTABLE } from "@edgepress/core/block-tree";

const t = (s: string) => s; // marks interface text for the admin catalog
const GROUPS: { name: string; types: BlockType[] }[] = [
  { name: t("Layout"), types: ["columns", "spacer"] },
  { name: t("Top of page"), types: ["hero", "slideshow", "header"] },
  { name: t("Text and media"), types: ["richtext", "image", "imageText", "gallery", "video", "embed", "beforeAfter", "youtubeFeed"] },
  { name: t("Sections"), types: ["cards", "stats", "steps", "featuredProject", "testimonials", "faq", "cta"] },
  { name: t("Forms and sales"), types: ["contactForm", "newsletter", "booking", "payment"] },
  { name: t("Code"), types: ["html"] },
];

/** Choose a block to add. Inside a column only blocks that fit a column are offered. */
export function BlockPicker({ inColumn, onPick, onClose }: { inColumn: boolean; onPick: (t: BlockType) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const groups = useMemo(() => {
    const known = new Set(GROUPS.flatMap((g) => g.types));
    const all = [...GROUPS, { name: t("More"), types: BLOCK_ORDER.filter((t) => !known.has(t)) }];
    const query = q.trim().toLowerCase();
    return all
      .map((g) => ({ ...g, types: g.types.filter((t) => (!inColumn || NESTABLE.has(t)) && (!query || BLOCKS[t].label.toLowerCase().includes(query) || t.toLowerCase().includes(query))) }))
      .filter((g) => g.types.length);
  }, [q, inColumn]);
  return (
    <Modal title={inColumn ? t("Add a block to the column") : t("Add a block")} onClose={onClose} wide>
      <input className="field mb-3" autoFocus placeholder="Search blocks" aria-label="Search blocks" value={q} onChange={(e) => setQ(e.target.value)} />
      {groups.map((g) => (
        <section key={g.name} className="mb-3">
          <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-soft">{g.name}</h3>
          <div className="ed-picker-grid">
            {g.types.map((t) => (
              <button key={t} type="button" className="ed-picker-item" onClick={() => onPick(t)}>
                <Icon name={BLOCK_ICON[t]} size={18} />
                <span>{BLOCKS[t].label}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
      {!groups.length && <p className="py-6 text-center text-sm text-ink-soft">No block matches “{q}”.</p>}
    </Modal>
  );
}
