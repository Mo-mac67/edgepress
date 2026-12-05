"use client";
import { useT } from "./i18n";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

/* EdgePress 3.0 studio pieces: command palette, next-steps checklist, optional guided tour, and the
   guides for connecting a domain and updating. All state stays in this browser (try/catch: storage may be blocked). */

const store = {
  get(k: string) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

// ───────────────────────── Command palette ─────────────────────────
export type Command = { id: string; label: string; group: string; hint?: string; run: () => void };

export function CommandPalette({ open, onClose, commands }: { open: boolean; onClose: () => void; commands: Command[] }) {
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? commands.filter((c) => (c.label + " " + c.group + " " + (c.hint ?? "")).toLowerCase().includes(t)) : commands;
  }, [q, commands]);
  // Focus moves into the palette when it opens and back to whatever opened it when it closes.
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const id = setTimeout(() => input.current?.focus(), 0);
    return () => { clearTimeout(id); opener?.focus?.(); };
  }, [open]);
  if (!open) return null;
  const pick = (c?: Command) => { if (!c) return; onClose(); setQ(""); setI(0); c.run(); };
  return (
    <div className="ep3-overlay" role="dialog" aria-modal="true" aria-label="Command palette" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="ep3-palette">
        <div className="ep3-palette-search">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input ref={input} value={q} placeholder="Search pages, settings and actions…" aria-label="Search commands"
            onChange={(e) => { setQ(e.target.value); setI(0); }}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              else if (e.key === "ArrowDown") { e.preventDefault(); setI((x) => Math.min(x + 1, list.length - 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setI((x) => Math.max(x - 1, 0)); }
              else if (e.key === "Enter") pick(list[i]);
            }} />
          <kbd>Esc</kbd>
        </div>
        <ul className="ep3-palette-list" role="listbox">
          {list.length === 0 && <li className="ep3-empty">Nothing matches “{q}”.</li>}
          {list.map((c, n) => {
            const head = n === 0 || list[n - 1].group !== c.group ? c.group : "";
            return (
              <li key={c.id}>
                {head && <p className="ep3-palette-group">{head}</p>}
                <button type="button" role="option" aria-selected={n === i} data-active={n === i || undefined} onMouseEnter={() => setI(n)} onClick={() => pick(c)}>
                  <span>{c.label}</span>{c.hint && <small>{c.hint}</small>}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="ep3-palette-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>Ctrl</kbd><kbd>K</kbd> toggle</span></div>
      </div>
    </div>
  );
}

// ───────────────────────── Guides (modal) ─────────────────────────
export function Guide({ kind, onClose }: { kind: "domain" | "update" | null; onClose: () => void }) {
  if (!kind) return null;
  return (
    <div className="ep3-overlay" role="dialog" aria-modal="true" aria-label={kind === "domain" ? "Connect your domain" : "Update EdgePress"} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="ep3-modal">
        <button type="button" className="ep3-modal-x" aria-label="Close" onClick={onClose}>×</button>
        {kind === "domain" ? (
          <>
            <p className="ep3-eyebrow">Domain</p>
            <h2>Move from workers.dev to your own address</h2>
            <p className="ep3-muted">Your domain must be on the same Cloudflare account. Email (MX) and all other DNS records are never changed.</p>
            <ol className="ep3-steps">
              <li><b>Test on a sub-address first.</b> On your computer, run the EdgePress toolkit and choose <i>7 · Connect a domain</i>. Enter something like <code>new.{hostGuess()}</code>. It goes live in a few minutes, alongside your current website.</li>
              <li><b>Check everything</b> on that address: pages, forms, booking, the admin.</li>
              <li><b>Switch the main address when ready.</b> The toolkit will not replace a website that is already running there. In the Cloudflare dashboard open <i>DNS → Records</i> and delete only the record for the main address (type A, AAAA or CNAME named <code>@</code> or <code>www</code>), then run <i>Connect a domain</i> again with the main address. Leave MX and TXT records alone: they carry your email.</li>
              <li><b>Done.</b> The site now answers at your domain with a free certificate. The workers.dev address keeps working too.</li>
            </ol>
            <div className="ep3-code"><span>Windows (PowerShell)</span><code>irm https://github.com/Mo-mac67/edgepress/releases/latest/download/edgepress.ps1 | iex</code></div>
          </>
        ) : (
          <>
            <p className="ep3-eyebrow">Updates</p>
            <h2>Keeping EdgePress up to date</h2>
            <p className="ep3-muted">A banner appears on the dashboard when a new version is out. Updating never touches your content, settings or secrets.</p>
            <ol className="ep3-steps">
              <li>On your computer, run the toolkit and choose <i>3 · Update a site</i>.</li>
              <li>It backs up the database, installs the new version and checks that the site is healthy.</li>
              <li>If anything is wrong it rolls back to the previous version by itself and tells you where the backup is.</li>
            </ol>
            <div className="ep3-code"><span>Windows (PowerShell)</span><code>irm https://github.com/Mo-mac67/edgepress/releases/latest/download/edgepress.ps1 | iex</code></div>
            <div className="ep3-code"><span>macOS / Linux</span><code>curl -fsSL https://github.com/Mo-mac67/edgepress/releases/latest/download/install.sh | bash</code></div>
          </>
        )}
      </div>
    </div>
  );
}
function hostGuess() {
  if (typeof location === "undefined") return "yourdomain.com";
  const h = location.hostname;
  return h.endsWith(".workers.dev") ? "yourdomain.com" : h.replace(/^www\./, "");
}

// ───────────────────────── Next steps ─────────────────────────
type Step = { id: string; title: string; detail: string; done: boolean; action: string; run: () => void };

export function NextSteps({ go, openGuide, startTour }: { go: (tab: string) => void; openGuide: (k: "domain" | "update") => void; startTour: () => void }) {
  const [state, setState] = useState<{ twofa: boolean; ai: boolean; published: number; domain: boolean } | null>(null);
  const [hidden, setHidden] = useState(() => store.get("ep3-steps-hidden") === "1");
  const [toured] = useState(() => store.get("ep3-toured") === "1");
  const tr = useT();
  useEffect(() => {
    let live = true;
    const j = (u: string) => fetch(u).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    Promise.all([j("/api/admin/2fa"), j("/api/admin/ai"), j("/api/admin/pages")]).then(([t, a, p]) => {
      if (!live) return;
      const pages = (p?.pages ?? []) as { status?: string }[];
      setState({ twofa: !!t?.enabled, ai: !!a?.ready, published: pages.filter((x) => x.status === "published").length, domain: !location.hostname.endsWith(".workers.dev") });
    });
    return () => { live = false; };
  }, []);
  if (!state || hidden) return null;
  const steps: Step[] = [
    { id: "pw", title: "Admin secured", detail: "Your password is set.", done: true, action: "", run: () => {} },
    { id: "tour", title: "Take the 1-minute tour", detail: "Where everything is, and the Ctrl+K shortcut.", done: toured, action: "Start tour", run: startTour },
    { id: "ai", title: "Connect AI", detail: "Free Workers AI or your own key powers the builder, writer and translator.", done: state.ai, action: "Open AI settings", run: () => go("ai") },
    { id: "pages", title: "Review and publish your pages", detail: state.published ? `${state.published} page${state.published === 1 ? "" : "s"} live.` : "Generated pages start as drafts: check them, then publish.", done: state.published > 0, action: "Open pages", run: () => go("pages") },
    { id: "brand", title: "Make it yours", detail: "Logo, colours and fonts in Appearance.", done: store.get("ep3-brand-seen") === "1", action: "Open Appearance", run: () => { store.set("ep3-brand-seen", "1"); go("appearance"); } },
    { id: "2fa", title: "Turn on two-factor sign-in", detail: "Protects the admin even if your password leaks.", done: state.twofa, action: "Open Security", run: () => go("settings") },
    { id: "domain", title: "Connect your domain", detail: "Move from workers.dev to your own address, safely.", done: state.domain, action: "Show me how", run: () => openGuide("domain") },
  ];
  const done = steps.filter((s) => s.done).length;
  return (
    <section className="ep3-card ep3-next" data-tour="next">
      <header>
        <div>
          <p className="ep3-eyebrow">Get started</p>
          <h2>{tr("Next steps")} <span className="ep3-muted">{tr("{done} of {total} done", { done, total: steps.length })}</span></h2>
        </div>
        <button type="button" className="ep3-link" onClick={() => { store.set("ep3-steps-hidden", "1"); setHidden(true); }}>Hide</button>
      </header>
      <div className="ep3-progress" aria-hidden="true"><span style={{ width: `${(done / steps.length) * 100}%` }} /></div>
      <ol>
        {steps.map((s) => (
          <li key={s.id} data-done={s.done || undefined}>
            <span className="ep3-tick" aria-hidden="true">{s.done ? "✓" : ""}</span>
            <div><b>{s.title}</b><p>{s.detail}</p></div>
            {!s.done && s.action && <button type="button" className="ep3-btn" onClick={s.run}>{s.action}</button>}
          </li>
        ))}
      </ol>
      <footer><button type="button" className="ep3-link" onClick={() => openGuide("update")}>How updates work</button></footer>
    </section>
  );
}

// ───────────────────────── Tour ─────────────────────────
const TOUR = [
  { sel: '[data-tour="nav"]', title: "Everything lives here", body: "Content, leads, growth tools and settings, grouped. Collapse the rail with the button at the top for more room." },
  { sel: '[data-tour="search"]', title: "Jump anywhere: Ctrl K", body: "Press Ctrl+K (⌘K on Mac) to open any section or run an action without the mouse." },
  { sel: '[data-tour="tab-pages"]', title: "Pages", body: "Edit with blocks, schedule, preview a draft, publish. AI-generated pages start here as drafts." },
  { sel: '[data-tour="tab-appearance"]', title: "Appearance", body: "Colours, fonts and corners for the whole site, in one place." },
  { sel: '[data-tour="tab-leads"]', title: "Leads", body: "Every form and booking lands here, with AI-drafted replies." },
  { sel: '[data-tour="tab-settings"]', title: "Security", body: "Password, two-factor sign-in, recovery codes and team access." },
  { sel: '[data-tour="view-site"]', title: "See it live", body: "Opens the public site in a new tab." },
];

export function Tour({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [n, setN] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const steps = useMemo(() => (open && typeof document !== "undefined" ? TOUR.filter((s) => document.querySelector(s.sel)) : []), [open]);
  const measure = useCallback(() => {
    const el = steps[n] ? document.querySelector(steps[n].sel) : null;
    if (el) { el.scrollIntoView({ block: "nearest" }); setRect(el.getBoundingClientRect()); }
  }, [steps, n]);
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(measure, 30);
    window.addEventListener("resize", measure);
    return () => { clearTimeout(t); window.removeEventListener("resize", measure); };
  }, [open, measure]);
  if (!open || !steps.length || !rect) return null;
  const finish = () => { store.set("ep3-toured", "1"); setN(0); onClose(); };
  const s = steps[n];
  const below = rect.bottom + 200 < window.innerHeight;
  const left = Math.min(Math.max(12, rect.left), window.innerWidth - 332);
  return (
    <div className="ep3-tour" role="dialog" aria-modal="true" aria-label="Guided tour">
      <div className="ep3-spot" style={{ top: rect.top - 6, left: rect.left - 6, width: rect.width + 12, height: rect.height + 12 }} />
      <div className="ep3-tip" style={{ top: below ? rect.bottom + 14 : Math.max(12, rect.top - 190), left }}>
        <p className="ep3-eyebrow">Tour · {n + 1} of {steps.length}</p>
        <h3>{s.title}</h3>
        <p>{s.body}</p>
        <div className="ep3-tip-actions">
          <button type="button" className="ep3-link" onClick={finish}>Skip</button>
          <span>
            {n > 0 && <button type="button" className="ep3-btn ep3-btn-ghost" onClick={() => setN(n - 1)}>Back</button>}
            <button type="button" className="ep3-btn ep3-btn-primary" onClick={() => (n + 1 < steps.length ? setN(n + 1) : finish())}>{n + 1 < steps.length ? "Next" : "Done"}</button>
          </span>
        </div>
      </div>
    </div>
  );
}

/** Offer the tour once, on the first visit to the dashboard. */
export function useFirstVisitTour(): [boolean, (v: boolean) => void] {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (store.get("ep3-toured") || store.get("ep3-tour-offered")) return;
    store.set("ep3-tour-offered", "1");
    const t = setTimeout(() => setOpen(true), 900);
    return () => clearTimeout(t);
  }, []);
  return [open, setOpen];
}
