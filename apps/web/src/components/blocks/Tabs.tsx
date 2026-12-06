"use client";

import { useId, useRef, useState } from "react";

/** Accessible tabs for the Tabs block (3.8): arrow keys move between tabs, panels are pre-sanitised HTML. */
export function Tabs({ items, edit }: { items: { label: string; html: string; labelAttrs?: Record<string, string>; htmlAttrs?: Record<string, string> }[]; edit?: boolean }) {
  const [active, setActive] = useState(0);
  const base = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (i: number) => {
    const n = (i + items.length) % items.length;
    setActive(n);
    refs.current[n]?.focus();
  };
  return (
    <div>
      <div role="tablist" className="flex flex-wrap gap-1 border-b border-line">
        {items.map((it, i) => (
          <button key={i} ref={(el) => { refs.current[i] = el; }} type="button" role="tab" id={`${base}-t${i}`} aria-controls={`${base}-p${i}`}
            aria-selected={active === i} tabIndex={active === i ? 0 : -1} onClick={() => setActive(i)}
            onKeyDown={(e) => {
              const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
              if (e.key === "ArrowRight") { e.preventDefault(); move(i + (rtl ? -1 : 1)); }
              else if (e.key === "ArrowLeft") { e.preventDefault(); move(i + (rtl ? 1 : -1)); }
              else if (e.key === "Home") { e.preventDefault(); move(0); }
              else if (e.key === "End") { e.preventDefault(); move(items.length - 1); }
            }}
            className={`-mb-px border-b-2 px-4 py-2.5 font-display text-sm font-semibold transition ${active === i ? "border-accent text-heading" : "border-transparent text-ink-soft hover:text-heading"}`}>
            <span {...(it.labelAttrs ?? {})}>{it.label}</span>
          </button>
        ))}
      </div>
      {items.map((it, i) => (
        <div key={i} role="tabpanel" id={`${base}-p${i}`} aria-labelledby={`${base}-t${i}`} hidden={!edit && active !== i}
          className={`prose pt-6 ${edit && active !== i ? "hidden" : ""}`} {...(it.htmlAttrs ?? {})} dangerouslySetInnerHTML={{ __html: it.html }} />
      ))}
    </div>
  );
}
