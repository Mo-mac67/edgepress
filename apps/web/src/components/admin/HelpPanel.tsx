"use client";

import { useContext, useEffect, useState } from "react";
import { Icon } from "./AdminIcon";
import { AdminLangContext } from "./i18n";
import { GUIDE_URL, HELP, HELP_UI, type HelpLang, type HelpSection } from "./help-content";

/**
 * 4.0 Help & guide: the key tasks in the admin's language (English or Persian), each with its steps, a link to the
 * place in the admin and, for some, a short screen recording. `?tab=help#gift-cards` opens one section.
 */
export function HelpPanel() {
  const adminLang = useContext(AdminLangContext);
  const lang: HelpLang = adminLang === "fa" ? "fa" : "en";
  const ui = HELP_UI[lang];
  const [query, setQuery] = useState("");
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());

  // A link to one section (#id) opens it and brings it into view.
  useEffect(() => {
    const go = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      if (!HELP.en.some((s) => s.id === id)) return;
      setOpened((o) => new Set(o).add(id));
      requestAnimationFrame(() => document.getElementById(`help-${id}`)?.scrollIntoView({ block: "start", behavior: "smooth" }));
    };
    go();
    window.addEventListener("hashchange", go);
    return () => window.removeEventListener("hashchange", go);
  }, []);

  const q = query.trim().toLowerCase();
  const sections = HELP[lang].filter((s) => !q || [s.title, s.intro, ...s.steps, ...(s.tips ?? [])].some((x) => x.toLowerCase().includes(q)));

  return (
    <div dir={lang === "fa" ? "rtl" : undefined} lang={lang} data-no-translate data-testid="help-panel">
      {/* Not a .card on bg-brand: the admin theme makes cards white (and brand white in dark mode), which hid this white text. */}
      <div className="flex flex-wrap items-end gap-4 rounded-xl bg-[var(--ep3-header)] p-6 text-white">
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-xl font-extrabold">{ui.heading}</h2>
          <p className="mt-2 text-sm text-white/80">{ui.lead}</p>
        </div>
        <a className="inline-flex items-center gap-2 rounded-lg bg-white/15 px-3 py-2 text-sm font-semibold hover:bg-white/25" href={GUIDE_URL[lang]} target="_blank" rel="noopener noreferrer">
          <Icon name="book" size={16} />{ui.guide}
        </a>
      </div>

      <input className="field mt-5 max-w-md" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={ui.search} aria-label={ui.search} />
      {sections.length === 0 && <p className="card mt-4 p-6 text-ink-soft">{ui.none}</p>}

      <div className="mt-4 grid items-start gap-3 lg:grid-cols-2">
        {sections.map((s) => (
          <HelpCard key={s.id} s={s} lang={lang} open={opened.has(s.id) || !!q}
            onToggle={(v) => setOpened((o) => { if (v === o.has(s.id)) return o; const n = new Set(o); if (v) n.add(s.id); else n.delete(s.id); return n; })} />
        ))}
      </div>
    </div>
  );
}

function HelpCard({ s, lang, open, onToggle }: { s: HelpSection; lang: HelpLang; open: boolean; onToggle: (open: boolean) => void }) {
  const ui = HELP_UI[lang];
  return (
    <details id={`help-${s.id}`} className="card group scroll-mt-20 p-5" open={open} onToggle={(e) => onToggle((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="flex cursor-pointer items-center gap-3 font-display font-bold text-brand">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand"><Icon name={s.icon} size={18} /></span>
        <span className="min-w-0 flex-1">{s.title}</span>
        {s.video && <span className="rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent-dark">{ui.watch}</span>}
        <Icon name="chevron-down" size={16} className="shrink-0 transition group-open:rotate-180" />
      </summary>
      <div className="mt-4 ps-12">
        <p className="text-sm text-ink-soft">{s.intro}</p>
        {s.video && open && (
          // Loaded only when the section is opened; recorded in the admin's language.
          <video className="mt-3 w-full rounded-lg border border-line bg-black/5" controls muted playsInline preload="metadata" poster={`/help/${s.video}-${lang}.jpg`} aria-label={s.title}>
            <source src={`/help/${s.video}-${lang}.mp4`} type="video/mp4" />
          </video>
        )}
        <ol className="mt-3 list-decimal space-y-2 ps-4 text-sm text-ink">
          {s.steps.map((step, i) => <li key={i}>{step}</li>)}
        </ol>
        {s.tips && (
          <div className="mt-3 rounded-lg bg-accent-soft/50 p-3">
            {s.tips.map((tip, i) => <p key={i} className="text-xs text-ink">💡 {tip}</p>)}
          </div>
        )}
        {s.tab && (
          <a className="btn-secondary mt-3 inline-flex text-sm" href={`?tab=${s.tab}`}>
            {ui.open} <Icon name={lang === "fa" ? "arrow-left" : "arrow-right"} size={14} />
          </a>
        )}
      </div>
    </details>
  );
}
