"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon } from "./AdminIcon";
import { CodeEditor } from "./CodeEditor";
import { Modal, useAdminUI } from "./ui";

const t = (s: string) => s; // marks interface text for the admin catalog

type Type = "html" | "css" | "js";
type Placement = "head" | "body-start" | "body-end";
type Scope = "site" | "pages" | "except";
type Snippet = { id: string; name: string; type: Type; code: string; placement: Placement; scope: Scope; pages: string[]; enabled: boolean; notes?: string; trusted: boolean; updatedAt: string; migratedFrom?: string };
type PageRef = { id: string; slug: string; title: Record<string, string> };
type Draft = Omit<Snippet, "id" | "trusted" | "updatedAt"> & { id?: string };

const TYPE_LABEL: Record<Type, string> = { html: t("HTML"), css: t("CSS"), js: t("JavaScript") };
const PLACE_LABEL: Record<Placement, string> = { head: t("Head"), "body-start": t("Start of body"), "body-end": t("End of body") };
const PLACEHOLDER: Record<Type, string> = {
  html: "<!-- e.g. a widget's loader -->\n<script src=\"https://example.com/widget.js\" async></script>",
  css: "/* e.g. */\n.btn-primary { letter-spacing: .04em; }",
  js: "// e.g.\nconsole.log(\"Hello from a snippet\");",
};
/** Starting points for common snippets (placeholders to replace). */
const TEMPLATES: { name: string; draft: Partial<Draft> }[] = [
  { name: t("Custom CSS"), draft: { name: "Custom CSS", type: "css", placement: "head", code: "/* Your CSS: it applies on every page of the site. */\n" } },
  { name: t("Custom JavaScript"), draft: { name: "Custom JavaScript", type: "js", placement: "body-end", code: "// Runs at the end of each page, after the content.\n" } },
  { name: t("Verification meta tag"), draft: { name: "Site verification", type: "html", placement: "head", code: "<meta name=\"facebook-domain-verification\" content=\"PASTE-YOUR-CODE\">\n" } },
  { name: t("Chat or booking widget"), draft: { name: "Chat widget", type: "html", placement: "body-end", code: "<!-- Paste the widget code from its provider here -->\n" } },
];
const blank = (over: Partial<Draft> = {}): Draft => ({ name: "", type: "html", code: "", placement: "body-end", scope: "site", pages: [], enabled: true, notes: "", ...over });

/**
 * 4.0 Code snippets (owner only): code for the public site (analytics, pixels, chat widgets, CSS, JavaScript),
 * each with a switch, a place in the page and the pages it runs on. Saving code that runs asks first. Snippets
 * never run in the admin, the editor or the design preview.
 */
export function CodeSnippetsPanel() {
  const ui = useAdminUI();
  const [list, setList] = useState<Snippet[] | null>(null);
  const [pages, setPages] = useState<PageRef[]>([]);
  const [edit, setEdit] = useState<Draft | null>(null);
  const [migrated, setMigrated] = useState(false);

  const load = useCallback(async () => {
    const r = await fetch("/api/admin/code-snippets", { cache: "no-store" });
    const d = r.ok ? await r.json().catch(() => null) : null;
    setList(d?.snippets ?? []);
    setPages(d?.pages ?? []);
    if (d?.migrated) setMigrated(true);
  }, []);
  useEffect(() => {
    let live = true;
    fetch("/api/admin/code-snippets", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((d) => {
      if (!live) return;
      setList(d?.snippets ?? []);
      setPages(d?.pages ?? []);
      if (d?.migrated) setMigrated(true);
    }).catch(() => { if (live) setList([]); });
    return () => { live = false; };
  }, []);

  async function toggle(s: Snippet) {
    if (!s.enabled && !(await ui.confirm({ title: t("Turn this snippet on?"), message: s.trusted ? t("Its code runs in every visitor's browser on the pages it is for, from now on.") : t("This code was not saved on this site, so its scripts are removed until you open it, check it and save it."), confirmLabel: t("Turn on") }))) return;
    const r = await fetch(`/api/admin/code-snippets/${s.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: !s.enabled }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { ui.toast(d.error || t("That did not work"), "error"); return; }
    setList((l) => l?.map((x) => (x.id === s.id ? d.snippet : x)) ?? l);
    ui.toast(d.snippet.enabled ? t("Snippet on: it runs on the site now") : t("Snippet off"), "success");
  }
  async function remove(s: Snippet) {
    if (!(await ui.confirm({ title: t("Delete this snippet?"), message: t("Its code stops running on the site. This cannot be undone (a backup keeps it)."), confirmLabel: t("Delete snippet"), danger: true }))) return;
    const r = await fetch(`/api/admin/code-snippets/${s.id}`, { method: "DELETE" });
    if (!r.ok) { ui.toast(t("The snippet could not be deleted"), "error"); return; }
    setList((l) => l?.filter((x) => x.id !== s.id) ?? l);
    ui.toast(t("Snippet deleted"), "success");
  }

  const scopeText = (s: Pick<Snippet, "scope" | "pages">) => s.scope === "site" ? t("Whole site") : s.scope === "pages" ? t("Only on chosen pages") : t("Everywhere except chosen pages");
  const pageNames = (ids: string[]) => ids.map((id) => pages.find((p) => p.id === id)).filter(Boolean).map((p) => `/${p!.slug}`).join(", ");

  return (
    <section className="space-y-4" aria-label={t("Code snippets")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <p className="text-sm text-ink-soft">{t("Add code to your public site: analytics, pixels, chat widgets, your own CSS or JavaScript. Each snippet has a switch, a place in the page and the pages it runs on. Snippets never run in the admin, the editor or the design preview.")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <details className="relative">
            <summary className="btn-secondary cursor-pointer list-none"><Icon name="sparkle" size={16} />{t("Start from a template")}</summary>
            <div className="absolute end-0 z-20 mt-1 grid min-w-56 gap-1 rounded-xl border border-line bg-surface p-1 shadow-lg">
              {TEMPLATES.map((x) => <button key={x.name} type="button" className="rounded-lg px-3 py-2 text-start text-sm hover:bg-sand/60" onClick={(e) => { (e.currentTarget.closest("details") as HTMLDetailsElement).open = false; setEdit(blank(x.draft)); }}>{x.name}</button>)}
            </div>
          </details>
          <button type="button" className="btn-primary" onClick={() => setEdit(blank())}><Icon name="add" size={16} />{t("Add snippet")}</button>
        </div>
      </div>

      {migrated && <p className="rounded-xl border border-line bg-sand/50 p-3 text-sm">{t("Your custom code from Appearance is now a snippet: “Custom code (from Appearance)”. It runs as before.")}</p>}

      {list === null ? <p className="text-sm text-ink-soft">{t("Loading…")}</p> : list.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line p-8 text-center text-sm text-ink-soft">
          <Icon name="snippet" size={28} />
          <p className="mt-2">{t("No snippets yet. Add one, or start from a template.")}</p>
        </div>
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line bg-surface" aria-label={t("Code snippets")}>
          {list.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 p-3">
              <button type="button" role="switch" aria-checked={s.enabled} aria-label={`${s.enabled ? t("On") : t("Off")}: ${s.name}`} onClick={() => void toggle(s)}
                className={`relative h-6 w-11 shrink-0 rounded-full transition ${s.enabled ? "bg-accent" : "bg-line"}`}>
                <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${s.enabled ? "start-[22px]" : "start-0.5"}`} />
              </button>
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-ink" data-no-translate>{s.name}</p>
                <p className="flex flex-wrap items-center gap-1.5 text-xs text-ink-soft">
                  <span className="rounded bg-sand px-1.5 py-0.5 font-semibold">{TYPE_LABEL[s.type]}</span>
                  <span>{PLACE_LABEL[s.placement]}</span> · <span>{scopeText(s)}</span>
                  {s.scope !== "site" && <span data-no-translate>({pageNames(s.pages) || "–"})</span>}
                  {!s.trusted && <span className="rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-900">{t("Not saved on this site: scripts are removed until you save it")}</span>}
                </p>
              </div>
              <button type="button" className="btn-secondary py-1.5 text-sm" onClick={() => setEdit({ ...s, notes: s.notes ?? "" })}><Icon name="edit" size={15} />{t("Edit")}</button>
              <button type="button" className="ed-icon text-red-700" aria-label={`${t("Delete")}: ${s.name}`} title={t("Delete")} onClick={() => void remove(s)}><Icon name="trash" size={16} /></button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-ink-soft">{t("Code is public: anyone can read it in the page source. Never put passwords or secret keys in a snippet. Google Analytics, Tag Manager and the Meta pixel also have their own fields in SEO.")}</p>

      {edit && <SnippetEditor draft={edit} pages={pages} onClose={() => setEdit(null)} onSaved={(s) => { setEdit(null); setList((l) => (l ? (l.some((x) => x.id === s.id) ? l.map((x) => (x.id === s.id ? s : x)) : [...l, s]) : [s])); void load(); }} />}
    </section>
  );
}

function SnippetEditor({ draft, pages, onClose, onSaved }: { draft: Draft; pages: PageRef[]; onClose: () => void; onSaved: (s: Snippet) => void }) {
  const ui = useAdminUI();
  const [d, setD] = useState<Draft>(draft);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const shown = useMemo(() => pages.filter((p) => !q.trim() || `${p.title.en ?? ""} ${p.slug}`.toLowerCase().includes(q.trim().toLowerCase())), [pages, q]);

  async function save() {
    setError("");
    if (!d.name.trim()) { setError(t("Give the snippet a name")); return; }
    if (d.scope !== "site" && !d.pages.length) { setError(t("Choose at least one page")); return; }
    if (d.enabled && d.code.trim() && !(await ui.confirm({
      title: t("Save and run this code?"),
      message: t("It runs in the browser of every visitor of the pages you chose, as soon as you save. Only use code from sources you trust."),
      confirmLabel: t("Save and run"),
    }))) return;
    setBusy(true);
    try {
      const body = { name: d.name, type: d.type, code: d.code, placement: d.placement, scope: d.scope, pages: d.pages, enabled: d.enabled, notes: d.notes };
      const r = await fetch(d.id ? `/api/admin/code-snippets/${d.id}` : "/api/admin/code-snippets", { method: d.id ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const res = await r.json().catch(() => ({}));
      if (!r.ok) { setError(res.error || t("The snippet could not be saved")); return; }
      ui.toast(res.snippet.enabled ? t("Snippet saved: it runs on the site now") : t("Snippet saved (off)"), "success");
      onSaved(res.snippet);
    } finally { setBusy(false); }
  }

  const radio = <V extends string>(name: string, value: V, current: V, onPick: (v: V) => void, label: string, hint: string) => (
    <label className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 ${current === value ? "border-accent bg-accent/5" : "border-line"}`}>
      <input type="radio" name={name} className="mt-1" checked={current === value} onChange={() => onPick(value)} />
      <span><span className="block text-sm font-semibold text-ink">{label}</span><span className="block text-xs text-ink-soft">{hint}</span></span>
    </label>
  );

  return (
    <Modal title={d.id ? t("Edit snippet") : t("New snippet")} onClose={onClose} wide>
      <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
        <label className="block text-sm font-semibold">{t("Name")}
          <input className="field mt-1" value={d.name} onChange={(e) => set("name", e.target.value)} maxLength={80} placeholder={t("e.g. Chat widget")} autoFocus />
        </label>
        <div className="text-sm font-semibold">{t("Language")}
          <div className="mt-1 flex gap-1" role="radiogroup" aria-label={t("Language")}>
            {(["html", "css", "js"] as Type[]).map((ty) => (
              <button key={ty} type="button" role="radio" aria-checked={d.type === ty} onClick={() => set("type", ty)} className={`rounded-lg border px-3 py-2 text-sm ${d.type === ty ? "border-accent bg-accent/10 font-semibold" : "border-line"}`}>{TYPE_LABEL[ty]}</button>
            ))}
          </div>
        </div>
      </div>
      <div className="mt-3">
        <span className="mb-1 block text-sm font-semibold">{t("Code")}</span>
        <CodeEditor value={d.code} onChange={(v) => set("code", v)} minHeight={220} ariaLabel={t("Snippet code")} placeholder={PLACEHOLDER[d.type]} />
        <small className="mt-1 block text-xs text-ink-soft">{d.type === "css" ? t("Write the CSS only: the style tag is added for you.") : d.type === "js" ? t("Write the JavaScript only: the script tag is added for you.") : t("Any HTML, script and style tags included.")}</small>
      </div>
      <fieldset className="mt-4">
        <legend className="text-sm font-semibold">{t("Where in the page")}</legend>
        <div className="mt-1.5 grid gap-2 sm:grid-cols-3">
          {radio("place", "head", d.placement, (v) => set("placement", v), t("Head"), t("Meta tags, styles and loaders that must come first."))}
          {radio("place", "body-start", d.placement, (v) => set("placement", v), t("Start of body"), t("Right after the opening body tag (e.g. a Tag Manager noscript)."))}
          {radio("place", "body-end", d.placement, (v) => set("placement", v), t("End of body"), t("After the content: chat widgets and most scripts."))}
        </div>
      </fieldset>
      <fieldset className="mt-4">
        <legend className="text-sm font-semibold">{t("Where on the site")}</legend>
        <div className="mt-1.5 grid gap-2 sm:grid-cols-3">
          {radio("scope", "site", d.scope, (v) => set("scope", v), t("Whole site"), t("Every page, post and listing."))}
          {radio("scope", "pages", d.scope, (v) => set("scope", v), t("Only on chosen pages"), t("Runs once the page has loaded."))}
          {radio("scope", "except", d.scope, (v) => set("scope", v), t("Everywhere except chosen pages"), t("Runs once the page has loaded."))}
        </div>
        {d.scope !== "site" && (
          <div className="mt-2">
            <input className="field" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Find a page")} aria-label={t("Find a page")} />
            <ul className="mt-1.5 max-h-48 divide-y divide-line overflow-auto rounded-xl border border-line" aria-label={t("Pages")}>
              {shown.map((p) => (
                <li key={p.id}>
                  <label className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm hover:bg-sand/50">
                    <input type="checkbox" checked={d.pages.includes(p.id)} onChange={(e) => set("pages", e.target.checked ? [...d.pages, p.id] : d.pages.filter((x) => x !== p.id))} />
                    <span className="min-w-0 truncate" data-no-translate>{p.title.en || p.slug || "Home"} <span className="text-ink-soft">/{p.slug}</span></span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        )}
      </fieldset>
      <label className="mt-4 block text-sm font-semibold">{t("Notes (optional)")}
        <input className="field mt-1" value={d.notes ?? ""} onChange={(e) => set("notes", e.target.value)} maxLength={500} placeholder={t("What it is for, where it came from")} />
      </label>
      <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={d.enabled} onChange={(e) => set("enabled", e.target.checked)} /><span>{t("On: run it on the site")}</span></label>
      {error && <p className="mt-3 text-sm font-semibold text-red-700" role="alert">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={onClose}>{t("Cancel")}</button>
        <button type="button" className="btn-primary" onClick={() => void save()} disabled={busy}><Icon name="check" size={16} />{busy ? t("Saving…") : t("Save snippet")}</button>
      </div>
    </Modal>
  );
}
