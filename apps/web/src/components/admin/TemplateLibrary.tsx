"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon } from "./AdminIcon";
import { useAdminUI } from "./ui";

const t = (s: string) => s;

export type TemplateInfo = { id: string; name: string; category: string; description: string; accent: string; dark: boolean; preview: string; pages: { slug: string; title: string }[] };
export type PendingInfo = { id: string; name: string; at: string; pages: { id: string; slug: string; kind: "new" | "staged" | "replaced"; title: string; exists: boolean }[] };
type Library = { templates: TemplateInfo[]; pending: PendingInfo | null; ai: { text: boolean; images: boolean }; brandName: string };
export type InstallProgress = { stage: "install" | "texts" | "photos" | "done"; done: number; total: number; problems: string[] };
export type InstallResult = { pages: number; homeId: string | null; name: string; problems: string[] };

async function call(body: Record<string, unknown>) {
  const res = await fetch("/api/admin/site-templates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || t("Something went wrong."));
  return data;
}

export async function loadLibrary(): Promise<Library> {
  const res = await fetch("/api/admin/site-templates");
  if (!res.ok) throw new Error(t("The templates could not be loaded."));
  return res.json();
}

/**
 * Installs a template (design draft + draft pages), then, when asked, rewrites each page's texts for the business
 * (one AI call per page) and makes a photo for each picture (one Workers AI call each). A page or photo that fails
 * is reported and skipped; the install itself stays.
 */
export async function runTemplateInstall(opts: { id: string; brandName?: string; business?: string; photos?: boolean }, onProgress: (p: InstallProgress) => void): Promise<InstallResult> {
  const problems: string[] = [];
  onProgress({ stage: "install", done: 0, total: 1, problems });
  const r = await call({ action: "install", id: opts.id, brandName: opts.brandName });
  if (opts.business?.trim()) {
    const lib = await loadLibrary();
    const pages = lib.pending?.pages.filter((p) => p.exists) ?? [];
    for (let i = 0; i < pages.length; i++) {
      onProgress({ stage: "texts", done: i, total: pages.length, problems });
      try { await call({ action: "fill", pageId: pages[i].id, business: opts.business }); }
      catch (e) { problems.push(`${pages[i].title}: ${e instanceof Error ? e.message : t("the texts could not be written")}`); }
    }
  }
  if (opts.photos) {
    const { slots } = (await call({ action: "slots" })) as { slots: { pageId: string; blockId: string; path: (string | number)[] }[] };
    for (let i = 0; i < slots.length; i++) {
      onProgress({ stage: "photos", done: i, total: slots.length, problems });
      try { await call({ action: "photo", ...slots[i] }); }
      catch (e) {
        problems.push(e instanceof Error ? e.message : t("A photo could not be made."));
        if (/turned off|not available|budget/i.test(String(e))) break; // the rest would fail the same way
      }
    }
  }
  onProgress({ stage: "done", done: 1, total: 1, problems });
  return { pages: Number(r.pages ?? 0), homeId: r.homeId ?? null, name: String(r.name ?? ""), problems };
}

export function ProgressSteps({ progress, texts, photos }: { progress: InstallProgress; texts: boolean; photos: boolean }) {
  const order = ["install", "texts", "photos", "done"];
  const at = order.indexOf(progress.stage);
  const row = (stage: string, label: string) => {
    const i = order.indexOf(stage);
    const state = at > i ? "done" : at === i ? "now" : "next";
    return (
      <li key={stage} data-state={state}>
        <Icon name={state === "done" ? "ok" : state === "now" ? "refresh" : "clock"} size={16} />
        <span>{label}</span>
        {state === "now" && progress.total > 1 && <span className="tl-count" data-no-translate>{progress.done + 1} / {progress.total}</span>}
      </li>
    );
  };
  return (
    <ol className="tl-steps" aria-live="polite">
      {row("install", t("Adding the design and the pages as drafts"))}
      {texts && row("texts", t("Writing the texts for your business"))}
      {photos && row("photos", t("Making photos"))}
    </ol>
  );
}

/**
 * 4.0 template library: eight complete sites (design, header and footer, menu, 4–6 pages) to preview at full
 * size and install as drafts, optionally with texts written for the business and generated photos.
 */
export function TemplateLibrary({ locale, onClose, onInstalled }: { locale: string; onClose: () => void; onInstalled?: () => void }) {
  const ui = useAdminUI();
  const [lib, setLib] = useState<Library | null>(null);
  const [error, setError] = useState("");
  const [category, setCategory] = useState("");
  const [view, setView] = useState<"grid" | "preview" | "install" | "working" | "done">("grid");
  const [current, setCurrent] = useState<TemplateInfo | null>(null);
  const [page, setPage] = useState(""); // the page shown (its tab is highlighted)
  const [framePage, setFramePage] = useState(""); // the page the preview frame was opened on
  const [device, setDevice] = useState<"desktop" | "phone">("desktop");
  const [brandName, setBrandName] = useState("");
  const [useAi, setUseAi] = useState(false);
  const [business, setBusiness] = useState("");
  const [photos, setPhotos] = useState(false);
  const [progress, setProgress] = useState<InstallProgress | null>(null);
  const [result, setResult] = useState<InstallResult | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    loadLibrary().then((l) => { setLib(l); setBrandName(l.brandName); }, (e: Error) => setError(e.message));
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && view !== "working") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, view]);

  const categories = useMemo(() => [...new Set(lib?.templates.map((x) => x.category) ?? [])], [lib]);
  const shown = lib?.templates.filter((x) => !category || x.category === category) ?? [];
  const open = (tpl: TemplateInfo, next: "preview" | "install") => { setCurrent(tpl); setPage(""); setFramePage(""); setView(next); };
  const showPage = (slug: string) => { setPage(slug); setFramePage(slug); };
  // A link followed inside the preview (its menu, a button) moves the page tabs along.
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin === location.origin && e.data?.type === "ep-template-page" && typeof e.data.slug === "string") setPage(e.data.slug);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  async function install() {
    if (!current) return;
    if (useAi && business.trim().length < 10) { setError(t("Describe your business in a sentence or two.")); return; }
    if (lib?.pending && !(await ui.confirm({ title: t("Replace the template waiting to be published?"), message: `${lib.pending.name}: ${t("its draft pages go to the Trash and its design draft is dropped.")}`, confirmLabel: t("Replace it") }))) return;
    setError(""); setView("working");
    try {
      const r = await runTemplateInstall({ id: current.id, brandName, business: useAi ? business : "", photos }, setProgress);
      setResult(r); setView("done");
      setLib(await loadLibrary());
      onInstalled?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Something went wrong."));
      setView("install");
    }
  }

  async function publish() {
    if (!(await ui.confirm({ title: t("Publish the new site?"), message: t("The new design, menu and every page of the template go live now. Each replaced page keeps its previous version (Undo publish in Pages), and Appearance can undo the design."), confirmLabel: t("Publish now") }))) return;
    setBusy(true);
    try { await call({ action: "publish" }); ui.toast(t("Published: your new site is live"), "success"); onInstalled?.(); onClose(); }
    catch (e) { setError(e instanceof Error ? e.message : t("Something went wrong.")); }
    finally { setBusy(false); }
  }

  const previewSrc = current ? `/${locale}/admin/template-preview/${current.id}${framePage ? `?p=${encodeURIComponent(framePage)}` : ""}` : "";

  return (
    <div className="tl" role="dialog" aria-modal="true" aria-label={t("Site templates")}>
      <div className="tl-backdrop" onClick={() => view !== "working" && onClose()} />
      <div className="tl-panel">
        <header className="tl-head">
          {view !== "grid" && view !== "working" && view !== "done" && (
            <button type="button" className="tl-back" onClick={() => setView(view === "install" ? "preview" : "grid")}><Icon name="arrow-left" size={16} />{t("Back")}</button>
          )}
          <h2>{view === "grid" ? t("Site templates") : current?.name}</h2>
          {view === "grid" && <p>{t("Complete sites for your kind of business: design, header and footer, menu and pages. Everything is added as drafts: nothing changes for visitors until you publish.")}</p>}
          {view === "preview" && current && (
            <div className="tl-preview-bar">
              <div className="az-seg" role="group" aria-label={t("Page")}>
                {current.pages.map((p) => <button key={p.slug} type="button" aria-pressed={page === p.slug} onClick={() => showPage(p.slug)}>{t(p.title)}</button>)}
              </div>
              <div className="az-seg" role="group" aria-label={t("Device")}>
                <button type="button" aria-pressed={device === "desktop"} onClick={() => setDevice("desktop")} title={t("Computer")}><Icon name="desktop" size={16} /></button>
                <button type="button" aria-pressed={device === "phone"} onClick={() => setDevice("phone")} title={t("Phone")}><Icon name="mobile" size={16} /></button>
              </div>
              <button type="button" className="btn-primary" onClick={() => setView("install")}>{t("Use this template")}</button>
            </div>
          )}
          {view !== "working" && <button type="button" className="tl-close" onClick={onClose} aria-label={t("Close")}><Icon name="x" size={20} /></button>}
        </header>

        {error && <p className="az-msg az-msg-error" role="alert"><Icon name="error" size={16} />{error}</p>}

        {view === "grid" && (
          <div className="tl-body">
            {lib?.pending && (
              <p className="az-msg az-msg-info"><Icon name="info" size={16} /><span><b data-no-translate>{lib.pending.name}</b> {t("is installed as a draft and waiting to be published.")}</span></p>
            )}
            <div className="tl-filters" role="group" aria-label={t("Kind of business")}>
              <button type="button" aria-pressed={!category} onClick={() => setCategory("")}>{t("All")}</button>
              {categories.map((c) => <button key={c} type="button" aria-pressed={category === c} onClick={() => setCategory(c)}>{t(c)}</button>)}
            </div>
            {!lib && !error && <p className="tl-loading">{t("Loading…")}</p>}
            <ul className="tl-grid">
              {shown.map((tpl) => (
                <li key={tpl.id} className="tl-card" data-template={tpl.id}>
                  <button type="button" className="tl-thumb" onClick={() => open(tpl, "preview")} aria-label={`${t("Preview")}: ${tpl.name}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- a static screenshot */}
                    <img src={tpl.preview} alt="" loading="lazy" width={640} height={400} />
                  </button>
                  <div className="tl-meta">
                    <span className="tl-cat">{t(tpl.category)}{tpl.dark ? ` · ${t("Dark")}` : ""}</span>
                    <b data-no-translate>{tpl.name}</b>
                    <small>{t(tpl.description)}</small>
                    <span className="tl-actions">
                      <button type="button" className="btn-secondary" onClick={() => open(tpl, "preview")}><Icon name="eye" size={16} />{t("Preview")}</button>
                      <button type="button" className="btn-primary" onClick={() => open(tpl, "install")}>{t("Use this template")}</button>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {view === "preview" && current && (
          <div className="tl-stage" data-device={device}>
            <iframe key={previewSrc} src={previewSrc} title={`${t("Preview")}: ${current.name}`} sandbox="allow-same-origin allow-scripts" />
          </div>
        )}

        {view === "install" && current && (
          <div className="tl-body tl-install">
            {/* eslint-disable-next-line @next/next/no-img-element -- a static screenshot */}
            <img className="tl-install-thumb" src={current.preview} alt="" width={640} height={400} />
            <div>
              <p className="tl-lede">{t("The template is added as drafts: its design (colours, fonts, header and footer, menu) and its pages. Pages that already exist at the same addresses get the new version as a draft, and visitors keep seeing them until you publish.")}</p>
              <label className="tl-field">{t("Business name")}
                <input className="field" value={brandName} maxLength={80} onChange={(e) => setBrandName(e.target.value)} />
              </label>
              <label className="tl-check">
                <input type="checkbox" checked={useAi} disabled={!lib?.ai.text} onChange={(e) => setUseAi(e.target.checked)} />
                <span><b>{t("Write the texts for my business")}</b><small>{lib?.ai.text ? t("AI rewrites the sample texts with what you describe (one request per page). Prices, reviews and team members stay as placeholders for you to fill in.") : t("Turn on AI in the AI settings to use this.")}</small></span>
              </label>
              {useAi && <textarea className="field tl-business" maxLength={1500} value={business} onChange={(e) => setBusiness(e.target.value)} placeholder={t("e.g. Nail studio in North York: gel and builder gel, nail art, pedicures. Calm, careful, spotless. Online booking.")} aria-label={t("Your business")} />}
              <label className="tl-check">
                <input type="checkbox" checked={photos} disabled={!lib?.ai.images} onChange={(e) => setPhotos(e.target.checked)} />
                <span><b>{t("Make photos for the pictures")}</b><small>{lib?.ai.images ? t("Workers AI makes a photo for each picture of places and work (about 10 to 15, a few seconds each, from your Cloudflare AI allowance). People are never generated: add real team photos yourself.") : t("Needs AI turned on with Cloudflare Workers AI.")}</small></span>
              </label>
              <div className="tl-actions-end">
                <button type="button" className="btn-secondary" onClick={() => setView("preview")}>{t("Preview first")}</button>
                <button type="button" className="btn-primary" onClick={() => void install()}>{t("Install as drafts")}</button>
              </div>
            </div>
          </div>
        )}

        {view === "working" && progress && (
          <div className="tl-body tl-working">
            <p className="tl-lede">{t("Keep this window open.")}</p>
            <ProgressSteps progress={progress} texts={useAi} photos={photos} />
          </div>
        )}

        {view === "done" && result && (
          <div className="tl-body tl-done">
            <span className="tl-done-icon"><Icon name="ok" size={28} /></span>
            <h3>{t("Your new site is ready as a draft")}</h3>
            <p className="tl-lede">{result.pages} {t("pages and a new design were added as drafts. Look at them in the editor (the design shows there too), change what you like, then publish everything at once.")}</p>
            {result.problems.length > 0 && (
              <div className="az-msg az-msg-warn" role="status"><Icon name="warning" size={16} /><span><b>{t("Some parts were skipped:")}</b> <span data-no-translate>{result.problems.slice(0, 4).join(" · ")}</span></span></div>
            )}
            <div className="tl-actions-end">
              <button type="button" className="btn-secondary" onClick={onClose}>{t("Keep as drafts")}</button>
              {result.homeId && <a className="btn-secondary" href={`/${locale}/admin/pages/${result.homeId}?design=draft`}><Icon name="edit" size={16} />{t("Open in the editor")}</a>}
              <button type="button" className="btn-primary" disabled={busy} onClick={() => void publish()}><Icon name="publish" size={16} />{t("Publish the site")}</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Shown in Pages and Appearance while an installed template waits to be published. */
export function TemplatePendingBar({ locale, onChange }: { locale: string; onChange?: () => void }) {
  const ui = useAdminUI();
  const [pending, setPending] = useState<PendingInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => { loadLibrary().then((l) => setPending(l.pending), () => setPending(null)); }, []);
  useEffect(() => { refresh(); }, [refresh]);
  if (!pending) return null;
  const home = pending.pages.find((p) => p.slug === "" && p.exists) ?? pending.pages.find((p) => p.exists);

  async function act(action: "publish" | "discard") {
    const ok = action === "publish"
      ? await ui.confirm({ title: t("Publish the new site?"), message: t("The new design, menu and every page of the template go live now. Each replaced page keeps its previous version (Undo publish in Pages), and Appearance can undo the design."), confirmLabel: t("Publish now") })
      : await ui.confirm({ title: t("Discard the template?"), message: t("Its new pages go to the Trash, pages it changed get their previous version back, and its design draft is dropped. The live site does not change."), confirmLabel: t("Discard"), danger: true });
    if (!ok) return;
    setBusy(true);
    try { await call({ action }); ui.toast(action === "publish" ? t("Published: your new site is live") : t("Template discarded"), "success"); setPending(null); onChange?.(); }
    catch (e) { ui.toast(e instanceof Error ? e.message : t("Something went wrong."), "error"); }
    finally { setBusy(false); }
  }

  return (
    <div className="az-msg az-msg-info tl-pending" role="status">
      <Icon name="board" size={16} />
      <span><b data-no-translate>{pending.name}</b> {t("is installed as a draft:")} {pending.pages.filter((p) => p.exists).length} {t("pages and a new design, waiting to be published.")}</span>
      {home && <a className="btn-secondary" href={`/${locale}/admin/pages/${home.id}?design=draft`}>{t("Review in the editor")}</a>}
      <button type="button" className="btn-primary" disabled={busy} onClick={() => void act("publish")}>{t("Publish the site")}</button>
      <button type="button" className="btn-secondary" disabled={busy} onClick={() => void act("discard")}>{t("Discard")}</button>
    </div>
  );
}
