"use client";

import { useEffect, useState } from "react";
import { useAdminLoad } from "./use-admin-load";
import { useRouter } from "next/navigation";
import { Icon } from "./AdminIcon";
import { useAdminUI } from "./ui";
import { CodeEditor } from "./CodeEditor";
import {
  FONT_PAIRS,
  presetToTheme,
  type ThemePreset,
  RADII,
  THEME_PRESETS,
  type FontPair,
  type HeaderStyle,
  type ThemeColors,
  type ThemeRadius,
  type ThemeSettings,
} from "@/lib/cms-types";

const COLOR_GROUPS: { title: string; keys: { key: keyof ThemeColors; label: string }[] }[] = [
  {
    title: "Primary (headers, footer, dark sections)",
    keys: [
      { key: "brand", label: "Primary" },
      { key: "brandDark", label: "Primary dark" },
      { key: "brandSoft", label: "Primary tint" },
    ],
  },
  {
    title: "Accent (buttons, highlights)",
    keys: [
      { key: "accent", label: "Accent" },
      { key: "accentDark", label: "Accent dark" },
      { key: "accentSoft", label: "Accent tint" },
      { key: "accentInk", label: "Text on accent" },
    ],
  },
  {
    title: "Surfaces (page & cards)",
    keys: [
      { key: "bg", label: "Page background" },
      { key: "surface", label: "Cards & panels" },
    ],
  },
  {
    title: "Backgrounds & text",
    keys: [
      { key: "sand", label: "Section tint A" },
      { key: "cream", label: "Section tint B" },
      { key: "heading", label: "Headings" },
      { key: "ink", label: "Text" },
      { key: "inkSoft", label: "Muted text" },
      { key: "line", label: "Borders" },
      { key: "lineDark", label: "Borders (dark bg)" },
    ],
  },
];

/** Fill tokens added after a theme was saved, each with the value it used to be
 *  hardcoded as — so an older theme keeps its exact look and every colour input
 *  stays controlled. */
function withDefaults(c: ThemeColors): ThemeColors {
  return {
    ...c,
    bg: c.bg ?? "#ffffff",
    surface: c.surface ?? "#ffffff",
    heading: c.heading ?? c.brand,
    accentInk: c.accentInk ?? "#ffffff",
  };
}

/** A miniature page rendered in the theme's OWN palette, font and corner radius
 *  — so the gallery shows what you'd actually get, not four colour chips. */
function ThemeThumb({ preset }: { preset: ThemePreset }) {
  const c = withDefaults(preset.colors);
  const r = RADII[preset.radius ?? "soft"];
  const font = FONT_PAIRS[preset.fontPair ?? "modern"];
  const onDarkHeader = (preset.headerStyle ?? "dark") === "dark";
  return (
    <div aria-hidden style={{ background: c.bg, fontFamily: font.body }}>
      {/* header */}
      <div
        className="flex items-center justify-between px-3 py-2"
        style={{ background: onDarkHeader ? c.brandDark : c.surface, borderBottom: `1px solid ${onDarkHeader ? c.brandDark : c.line}` }}
      >
        <span className="text-[10px] font-extrabold" style={{ color: onDarkHeader ? "#fff" : c.heading, fontFamily: font.display }}>
          Acme
        </span>
        <span className="px-2 py-[3px] text-[8px] font-bold" style={{ background: c.accent, color: c.accentInk, borderRadius: r.btn }}>
          Get a quote
        </span>
      </div>
      {/* hero */}
      <div className="px-3 pb-3 pt-4">
        <div className="h-2 w-3/4 rounded-sm" style={{ background: c.heading }} />
        <div className="mt-1.5 h-1.5 w-1/2 rounded-sm" style={{ background: c.inkSoft, opacity: 0.55 }} />
        <div className="mt-2.5 flex gap-1.5">
          <span className="h-4 w-14" style={{ background: c.accent, borderRadius: r.btn }} />
          <span className="h-4 w-10 border" style={{ borderColor: c.line, borderRadius: r.btn }} />
        </div>
      </div>
      {/* cards on a tinted band */}
      <div className="grid grid-cols-2 gap-2 px-3 pb-3 pt-2" style={{ background: c.sand }}>
        {[0, 1].map((i) => (
          <div key={i} className="p-2" style={{ background: c.surface, border: `1px solid ${c.line}`, borderRadius: r.card }}>
            <span className="block h-3 w-3" style={{ background: c.brandSoft, borderRadius: r.btn }} />
            <span className="mt-1.5 block h-1.5 w-4/5 rounded-sm" style={{ background: c.heading, opacity: 0.85 }} />
            <span className="mt-1 block h-1 w-3/5 rounded-sm" style={{ background: c.inkSoft, opacity: 0.5 }} />
          </div>
        ))}
      </div>
    </div>
  );
}

type DraftMeta = { at: string; source?: string; by?: string } | null;
const t = (s: string) => s; // marks interface text for the admin catalog

/**
 * Appearance (3.7): every change is a draft of the site's design, previewed on a real page of the site (any
 * page, desktop or mobile). Visitors keep the current design until Publish design; the previous design is kept
 * for one-click undo. The AI site builder and the mockup importer draft here too. Custom code is the exception:
 * scripts are never run in the preview, so it is saved on its own.
 */
export function ThemePanel() {
  const router = useRouter();
  const ui = useAdminUI();
  const [theme, setThemeState] = useState<ThemeSettings | null>(null);
  const [draft, setDraft] = useState<DraftMeta>(null);
  const [dirty, setDirty] = useState(false);
  const [hasUndo, setHasUndo] = useState(false);
  const [pages, setPages] = useState<{ id: string; slug: string; title: string }[]>([]);
  const [previewPage, setPreviewPage] = useState("");
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [nonce, setNonce] = useState(0);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [ioMsg, setIoMsg] = useState("");
  const setTheme = (next: ThemeSettings) => { setThemeState(next); setDirty(true); };

  useEffect(() => {
    fetch("/api/admin/theme").then(async (r) => {
      if (!r.ok) return;
      const d = (await r.json()) as { theme: ThemeSettings; draft: (DraftMeta & { theme?: ThemeSettings }) | null; hasUndo: boolean; pages: { id: string; slug: string; title: string }[] };
      // Backfill tokens added after this theme was saved so the color inputs
      // are always controlled and old sites keep their current look.
      const current = d.draft?.theme ? { ...d.theme, ...d.draft.theme } : d.theme;
      current.colors = withDefaults(current.colors);
      setThemeState(current);
      setCode(d.theme.customBodyHtml ?? "");
      setDraft(d.draft ? { at: d.draft.at, source: d.draft.source, by: d.draft.by } : null);
      setHasUndo(d.hasUndo);
      setPages(d.pages);
      setPreviewPage(d.pages.find((p) => p.slug === "")?.id ?? d.pages[0]?.id ?? "");
    });
  }, []);

  // Changes are kept as a draft a moment after you stop; the preview then shows them.
  useEffect(() => {
    if (!dirty || !theme) return;
    const timer = setTimeout(async () => {
      const res = await fetch("/api/admin/theme", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "draft", theme }) });
      if (!res.ok) return;
      const d = await res.json();
      setDraft({ at: d.draft.at, source: d.draft.source, by: d.draft.by });
      setDirty(false);
      setNonce((n) => n + 1);
    }, 700);
    return () => clearTimeout(timer);
  }, [dirty, theme]);

  if (!theme) return <p className="text-sm text-ink-soft">Loading…</p>;

  async function act(action: "publish" | "discard" | "undo") {
    if (action === "discard" && !(await ui.confirm({ title: t("Discard the design draft?"), message: t("The draft is removed. The site keeps its current design."), confirmLabel: t("Discard draft"), danger: true }))) return;
    if (action === "undo" && !(await ui.confirm({ title: t("Undo the last design publish?"), message: t("The design that was live before the last publish comes back, for every visitor."), confirmLabel: t("Undo publish") }))) return;
    setBusy(action);
    try {
      const res = await fetch("/api/admin/theme", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { ui.toast(d.error || t("That did not work"), "error"); return; }
      if (d.theme) { const next = { ...d.theme, colors: withDefaults(d.theme.colors) }; setThemeState(next); }
      setDirty(false);
      setDraft(null);
      if (action === "publish") { setHasUndo(true); ui.toast(t("Design published: every page uses it now"), "success"); }
      if (action === "undo") { setHasUndo(false); ui.toast(d.kept?.length ? t("Previous design restored. Parts changed since the publish (menu, brand name) keep their newer values.") : t("Previous design restored"), "success"); }
      if (action === "discard") ui.toast(t("Design draft discarded"), "success");
      setNonce((n) => n + 1);
      router.refresh();
    } finally { setBusy(null); }
  }

  async function saveCode() {
    setBusy("code");
    const res = await fetch("/api/admin/theme", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "code", customBodyHtml: code }) });
    setBusy(null);
    ui.toast(res.ok ? t("Custom code saved: it runs on every page") : t("Could not save the custom code"), res.ok ? "success" : "error");
  }

  /** Export the theme (design only — no content) as a portable .json file. */
  function exportTheme() {
    if (!theme) return;
    const blob = new Blob([JSON.stringify({ edgepressTheme: 1, theme }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${theme.preset || "custom"}.edgepress-theme.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    setIoMsg("Theme exported — a portable design file, no content included.");
    setTimeout(() => setIoMsg(""), 4000);
  }

  /** Import a .edgepress-theme.json — loads it for review; user still hits Save. */
  async function importTheme(file: File) {
    setIoMsg("");
    try {
      const data = JSON.parse(await file.text());
      const imported: ThemeSettings | undefined = data?.theme?.colors ? data.theme : data?.colors ? data : undefined;
      if (!imported?.colors) throw new Error("not a theme file");
      imported.colors = withDefaults(imported.colors);
      setTheme({ ...imported, preset: imported.preset || "custom" });
      setIoMsg("Theme loaded — review below, then Save & apply.");
    } catch {
      setIoMsg("That file isn't a valid EdgePress theme.");
    }
    setTimeout(() => setIoMsg(""), 5000);
  }

  const setColors = (patch: Partial<ThemeColors>) => {
    // Headings used to BE the primary colour. Keep them following Primary while
    // the two still match, so changing Primary behaves like it always did —
    // once you pick a different heading colour, they stay independent.
    const linked = patch.brand && theme.colors.heading === theme.colors.brand ? { heading: patch.brand } : null;
    setTheme({ ...theme, preset: "custom", colors: { ...theme.colors, ...patch, ...linked } });
  };

  const c = theme.colors;

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
      <div className="space-y-6">
        {/* Theme gallery */}
        <section className="card p-5">
          <h3 className="font-display font-bold text-brand">Theme gallery</h3>
          <p className="mt-1 text-sm text-ink-soft">
            A theme is the whole design — palette, typography and corners. Pick one to apply it, then fine-tune anything below.
          </p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {THEME_PRESETS.map((p) => {
              const active = theme.preset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setTheme(presetToTheme({ ...p, colors: withDefaults(p.colors) }, theme))}
                  className={`overflow-hidden rounded-xl border-2 text-left transition hover:shadow-md ${
                    active ? "border-accent" : "border-line hover:border-accent/50"
                  }`}
                >
                  <ThemeThumb preset={p} />
                  <div className="flex items-start justify-between gap-2 p-3">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-ink">{p.label}</span>
                      {p.description && <span className="mt-0.5 block text-xs leading-snug text-ink-soft">{p.description}</span>}
                    </span>
                    {active && <span className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-bold uppercase text-accent-dark">On</span>}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Colors */}
        <section className="card p-5">
          <h3 className="font-display font-bold text-brand">Colors</h3>
          {COLOR_GROUPS.map((g) => (
            <div key={g.title} className="mt-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-soft">{g.title}</p>
              <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
                {g.keys.map(({ key, label }) => (
                  <label key={key} className="flex items-center gap-2 rounded-lg border border-line p-2">
                    <input
                      type="color"
                      value={c[key] ?? "#ffffff"}
                      onChange={(e) => setColors({ [key]: e.target.value } as Partial<ThemeColors>)}
                      className="h-8 w-8 cursor-pointer rounded border-0 bg-transparent p-0"
                    />
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-medium text-ink">{label}</span>
                      <span className="block text-[10px] text-ink-soft">{c[key] ?? "—"}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          ))}
        </section>

        {/* Typography, shape, header */}
        <section className="card grid gap-5 p-5 sm:grid-cols-3">
          <div>
            <h3 className="font-display font-bold text-brand">Fonts</h3>
            <div className="mt-3 space-y-2">
              {(Object.keys(FONT_PAIRS) as FontPair[]).map((fp) => (
                <label key={fp} className={`flex cursor-pointer items-center gap-2 rounded-lg border p-2.5 text-sm ${theme.fontPair === fp ? "border-accent bg-accent-soft/40" : "border-line"}`}>
                  <input type="radio" name="fontPair" checked={theme.fontPair === fp} onChange={() => setTheme({ ...theme, fontPair: fp })} />
                  {FONT_PAIRS[fp].label}
                </label>
              ))}
            </div>
          </div>
          <div>
            <h3 className="font-display font-bold text-brand">Corners</h3>
            <div className="mt-3 space-y-2">
              {(Object.keys(RADII) as ThemeRadius[]).map((r) => (
                <label key={r} className={`flex cursor-pointer items-center gap-2 rounded-lg border p-2.5 text-sm ${theme.radius === r ? "border-accent bg-accent-soft/40" : "border-line"}`}>
                  <input type="radio" name="radius" checked={theme.radius === r} onChange={() => setTheme({ ...theme, radius: r })} />
                  {RADII[r].label}
                  <span className="ml-auto inline-block h-5 w-9 border-2 border-ink-soft" style={{ borderRadius: RADII[r].btn }} />
                </label>
              ))}
            </div>
          </div>
          <div>
            <h3 className="font-display font-bold text-brand">Header</h3>
            <div className="mt-3 space-y-2">
              {(["light", "dark"] as HeaderStyle[]).map((h) => (
                <label key={h} className={`flex cursor-pointer items-center gap-2 rounded-lg border p-2.5 text-sm capitalize ${theme.headerStyle === h ? "border-accent bg-accent-soft/40" : "border-line"}`}>
                  <input type="radio" name="headerStyle" checked={theme.headerStyle === h} onChange={() => setTheme({ ...theme, headerStyle: h })} />
                  {h}
                  <span className={`ml-auto inline-block h-5 w-9 rounded border ${h === "dark" ? "border-transparent" : "border-line"}`} style={{ background: h === "dark" ? c.brandDark : "#fff" }} />
                </label>
              ))}
            </div>
          </div>
        </section>

        {/* Custom CSS (Additional CSS / Blogger "Edit HTML" analog) */}
        <section className="card p-5">
          <h3 className="font-display font-bold text-brand">Custom CSS</h3>
          <p className="mt-1 text-sm text-ink-soft">
            Site-wide CSS, applied on top of the theme — override anything, add your own classes. Loaded on every page via the live stylesheet.
          </p>
          <div className="mt-3">
            <CodeEditor
              value={theme.customCss ?? ""}
              onChange={(v) => setTheme({ ...theme, customCss: v })}
              minHeight={220}
              ariaLabel="Custom CSS"
              placeholder={"/* e.g. */\n.btn-primary { letter-spacing: .02em; }"}
            />
          </div>

          <div className="mt-5 border-t border-line pt-4">
            <h4 className="text-sm font-semibold text-ink">Custom code</h4>
            <p className="mt-1 text-sm text-ink-soft">
              Raw HTML injected before <code>&lt;/body&gt;</code> on every page — analytics snippets, chat widgets, third-party embeds. Scripts run normally.
            </p>
            <div className="mt-2">
              <CodeEditor
                value={code}
                onChange={setCode}
                minHeight={160}
                ariaLabel="Custom code (before </body>)"
                placeholder={'<script>\n  // e.g. a chat widget loader\n</script>'}
              />
              <button type="button" className="btn-secondary mt-2 text-sm" onClick={saveCode} disabled={busy === "code"}>{busy === "code" ? t("Saving…") : t("Save custom code")}</button>
              <p className="mt-1 text-xs text-ink-soft">{t("Custom code is not part of the design draft: it applies when you save it, and never runs in the preview.")}</p>
            </div>
          </div>
          <SnippetsCard />
        </section>

        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => act("publish")} disabled={!draft || dirty || !!busy} className="btn-primary">
            <Icon name="publish" size={16} />{busy === "publish" ? t("Publishing…") : t("Publish design")}
          </button>
          {draft && <button type="button" onClick={() => act("discard")} disabled={!!busy} className="btn-secondary text-sm"><Icon name="discard" size={16} />{t("Discard draft")}</button>}
          {hasUndo && <button type="button" onClick={() => act("undo")} disabled={!!busy} className="btn-secondary text-sm"><Icon name="undo" size={16} />{t("Undo last publish")}</button>}
          <span className="mx-1 h-6 w-px bg-line" aria-hidden />
          <button type="button" onClick={exportTheme} className="btn-secondary text-sm">
            Export theme
          </button>
          <label className="btn-secondary cursor-pointer text-sm">
            Import theme
            <input
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) importTheme(f); e.target.value = ""; }}
            />
          </label>
          {ioMsg && <span className="text-sm font-medium text-accent-dark">{ioMsg}</span>}
        </div>
        <p className="-mt-3 text-xs text-ink-soft">
          A theme is a portable design file — colours, fonts, corners and custom CSS, with <strong>no content</strong>. Export it to reuse on another site, or import one someone shared.
        </p>
      </div>

      {/* Preview on a real page of the site */}
      <aside className="xl:sticky xl:top-24 xl:self-start">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-soft">{t("Preview")}</p>
          <select className="field max-w-[12rem] py-1 text-sm" aria-label={t("Page to preview")} value={previewPage} onChange={(e) => setPreviewPage(e.target.value)} data-no-translate>
            {pages.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
          <div className="ed-seg" role="radiogroup" aria-label={t("Preview width")}>
            <button type="button" role="radio" aria-checked={device === "desktop"} onClick={() => setDevice("desktop")} title={t("Desktop (1440 px)")}><Icon name="desktop" size={16} /></button>
            <button type="button" role="radio" aria-checked={device === "mobile"} onClick={() => setDevice("mobile")} title={t("Mobile (390 px)")}><Icon name="mobile" size={16} /></button>
          </div>
        </div>
        <p className={`mb-2 text-xs ${draft || dirty ? "font-semibold text-amber-700" : "text-ink-soft"}`}>
          {dirty ? t("Saving the draft…") : draft ? t("Draft: visitors still see the current design until you publish") : t("No unpublished design changes")}
          {draft?.source && !dirty && <span className="font-normal text-ink-soft"> · {draft.source}</span>}
        </p>
        {previewPage ? <DesignPreview pageId={previewPage} device={device} nonce={nonce} /> : <p className="text-sm text-ink-soft">{t("Create a page to preview the design on.")}</p>}
      </aside>
    </div>
  );
}

/** The chosen page with the drafted design, as the editor canvas renders it (no scripts, links off). */
function DesignPreview({ pageId, device, nonce }: { pageId: string; device: "desktop" | "mobile"; nonce: number }) {
  const [width, setWidth] = useState(360);
  const lang = typeof window === "undefined" ? "en" : window.location.pathname.split("/")[1] || "en";
  const deviceW = device === "desktop" ? 1440 : 390;
  const scale = Math.min(1, width / deviceW);
  const height = device === "desktop" ? 900 : 844;
  const src = `/${lang}/admin/canvas/${pageId}?design=draft&edit=0&n=${nonce}`;
  return (
    <div>
      <div ref={(el) => { if (el && Math.abs(el.clientWidth - width) > 2) setWidth(el.clientWidth); }} className="relative overflow-hidden rounded-lg border border-line bg-white" style={{ height: height * scale }}>
        <iframe key={src} src={src} title="Design preview" style={{ width: deviceW, height, transform: `scale(${scale})`, transformOrigin: "0 0", border: 0 }} />
      </div>
      <a href={src.replace(/&n=\d+$/, "")} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-accent-dark hover:underline"><Icon name="arrow-up-right" size={13} />{t("Open the preview at full size")}</a>
    </div>
  );
}

/** Reusable snippets — define once, use `[snippet name]` in any Custom HTML
 *  or rich-text content; editing here updates every page that uses it. */
function SnippetsCard() {
  interface Snippet { id: string; name: string; html: string; updatedAt: string }
  const [snippets, setSnippets] = useState<Snippet[]>([]);
  const [name, setName] = useState("");
  const [html, setHtml] = useState("");
  const [err, setErr] = useState("");
  const [savedMsg, setSavedMsg] = useState("");

  async function load(signal?: AbortSignal) {
    const res = await fetch("/api/admin/snippets", { signal });
    if (signal?.aborted) return;
    if (!res.ok) return;
    const { snippets } = await res.json();
    if (!signal?.aborted) setSnippets(snippets ?? []);
  }
  useAdminLoad(load);

  async function save() {
    setErr("");
    const res = await fetch("/api/admin/snippets", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, html }) });
    const d = await res.json().catch(() => ({}));
    if (res.ok) {
      setSavedMsg(`Saved — use [snippet ${d.snippet.name}] anywhere`);
      setTimeout(() => setSavedMsg(""), 3500);
      setName(""); setHtml("");
      load();
    } else setErr(d.error || "Couldn't save the snippet");
  }

  async function del(id: string) {
    await fetch(`/api/admin/snippets?id=${id}`, { method: "DELETE" });
    load();
  }

  return (
    <div className="mt-5 border-t border-line pt-4">
      <h4 className="text-sm font-semibold text-ink">Reusable snippets</h4>
      <p className="mt-1 text-sm text-ink-soft">
        Define a piece of HTML once and drop <code className="rounded bg-surface-soft px-1">[snippet name]</code> into any Custom HTML block, rich text, or HTML page. Edit it here — every page that uses it updates.
      </p>
      <div className="mt-2 grid gap-2">
        <input className="field max-w-xs" placeholder="Name (e.g. opening-hours)" value={name} onChange={(e) => setName(e.target.value)} />
        <CodeEditor value={html} onChange={setHtml} minHeight={110} ariaLabel="Snippet HTML" placeholder={'<div class="banner">We\'re open 7 days a week!</div>'} />
        <div><button onClick={save} className="btn-secondary text-sm">Save snippet</button></div>
        {err && <p className="text-sm text-red-600">{err}</p>}
        {savedMsg && <p className="text-sm font-medium text-accent-dark">{savedMsg}</p>}
      </div>
      {snippets.length > 0 && (
        <ul className="mt-3 divide-y divide-line">
          {snippets.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <button onClick={() => { setName(s.name); setHtml(s.html); }} className="min-w-0 truncate text-left font-medium text-brand hover:underline" title="Load into the editor">
                [snippet {s.name}]
              </button>
              <span className="flex shrink-0 items-center gap-3 text-xs text-ink-soft">
                {new Date(s.updatedAt).toLocaleDateString()}
                <button onClick={() => del(s.id)} className="font-semibold text-red-600">Delete</button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
