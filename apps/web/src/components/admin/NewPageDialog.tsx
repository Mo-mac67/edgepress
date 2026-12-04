"use client";

import { useMemo, useState } from "react";
import { Modal } from "./ui";
import { Icon } from "./AdminIcon";
import { BLOCK_ICON } from "./editor/block-icons";
import { PAGE_LAYOUTS } from "@edgepress/core/page-layouts";
import type { Page } from "@/lib/cms-types";

const t = (s: string) => s;
const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
const tx = (v: Record<string, string> | undefined, locale: string) => v?.[locale] || v?.en || "";

type Start = "blank" | "copy" | "layout";

/**
 * 4.0 New page: a title, and where the page starts from: a blank page, a copy of a page you already have (its
 * blocks and design, as a new draft with its own address), or one of the ready layouts (About, Services,
 * Contact, Booking…). Nothing goes live: the page opens in the editor as a draft.
 */
export function NewPageDialog({ locale, pages, onClose, onCreated }: { locale: string; pages: Page[]; onClose: () => void; onCreated: (id: string) => void }) {
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [start, setStart] = useState<Start>("blank");
  const [pageId, setPageId] = useState("");
  const [layout, setLayout] = useState(PAGE_LAYOUTS[0].id);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const live = useMemo(() => pages.filter((p) => !p.trashed), [pages]);
  const shown = useMemo(() => live.filter((p) => !query.trim() || `${tx(p.title, locale)} ${p.slug}`.toLowerCase().includes(query.trim().toLowerCase())), [live, query, locale]);
  const address = slugTouched ? slug : slugify(title);

  function pickLayout(id: string) {
    setLayout(id);
    // A layout suggests a title when there is none yet.
    if (!title.trim()) setTitle(tx(PAGE_LAYOUTS.find((l) => l.id === id)?.name, locale));
  }
  function pickPage(p: Page) {
    setPageId(p.id);
    if (!title.trim()) setTitle(`${tx(p.title, locale) || t("Home")} (${t("copy")})`);
  }

  async function create() {
    setError("");
    if (!title.trim()) { setError(t("Enter a title")); return; }
    if (!address) { setError(t("Enter an address")); return; }
    if (start === "copy" && !pageId) { setError(t("Choose the page to copy")); return; }
    setBusy(true);
    try {
      const res = await fetch("/api/admin/pages", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: title.trim(), slug: address, ...(start === "copy" ? { from: { pageId } } : start === "layout" ? { from: { layout } } : {}) }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { setError(d.error === "Slug already exists" ? t("A page already uses this address: choose another one.") : d.error || t("The page could not be created")); return; }
      onCreated(d.page.id);
    } finally { setBusy(false); }
  }

  const choice = (value: Start, icon: Parameters<typeof Icon>[0]["name"], label: string, hint: string) => (
    <label className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 ${start === value ? "border-accent bg-accent/5" : "border-line hover:bg-sand/50"}`}>
      <input type="radio" name="start" className="mt-1" checked={start === value} onChange={() => setStart(value)} />
      <span><span className="flex items-center gap-1.5 font-semibold text-brand"><Icon name={icon} size={16} />{label}</span><span className="block text-xs text-ink-soft">{hint}</span></span>
    </label>
  );

  return (
    <Modal title={t("New page")} onClose={onClose} wide>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-semibold">{t("Page title")}
          <input className="field mt-1" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("e.g. Pricing")} autoFocus />
        </label>
        <label className="block text-sm font-semibold">{t("Address")}
          <span className="mt-1 flex items-center gap-1 text-sm"><span className="text-ink-soft" data-no-translate>/{locale}/</span>
            <input className="field" value={address} onChange={(e) => { setSlugTouched(true); setSlug(slugify(e.target.value)); }} placeholder="pricing" aria-label={t("Address")} />
          </span>
        </label>
      </div>

      <p className="mt-4 text-sm font-semibold">{t("Start from")}</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label={t("Start from")}>
        {choice("blank", "page", t("A blank page"), t("Add blocks yourself."))}
        {choice("copy", "copy", t("A copy of a page"), t("Same blocks and design as a page you have."))}
        {choice("layout", "grid", t("A ready layout"), t("About, Services, Contact, Booking and more."))}
      </div>

      {start === "copy" && (
        <div className="mt-3">
          <input className="field" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Find a page")} aria-label={t("Find a page")} />
          <ul className="mt-2 max-h-56 divide-y divide-line overflow-auto rounded-xl border border-line" role="listbox" aria-label={t("Page to copy")}>
            {shown.map((p) => (
              <li key={p.id}>
                <button type="button" role="option" aria-selected={pageId === p.id} onClick={() => pickPage(p)} className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm ${pageId === p.id ? "bg-accent/10" : "hover:bg-sand/50"}`}>
                  <span className="min-w-0"><span className="block truncate font-semibold" data-no-translate>{tx(p.title, locale) || t("Home")}</span><span className="block truncate text-xs text-ink-soft" data-no-translate>/{p.slug}</span></span>
                  <span className="shrink-0 text-xs text-ink-soft">{p.mode === "html" ? "HTML" : `${(p.staged?.blocks ?? p.blocks).length} ${t("blocks")}`}{p.status === "draft" ? ` · ${t("draft")}` : ""}</span>
                </button>
              </li>
            ))}
            {!shown.length && <li className="px-3 py-2 text-sm text-ink-soft">{t("No page matches.")}</li>}
          </ul>
        </div>
      )}

      {start === "layout" && (
        <div className="mt-3 grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={t("Layout")}>
          {PAGE_LAYOUTS.map((l) => (
            <label key={l.id} className={`flex cursor-pointer gap-3 rounded-xl border p-3 ${layout === l.id ? "border-accent bg-accent/5" : "border-line hover:bg-sand/50"}`}>
              <input type="radio" name="layout" className="sr-only" checked={layout === l.id} onChange={() => pickLayout(l.id)} />
              <span className="flex w-14 shrink-0 flex-col gap-1 rounded-lg bg-sand/60 p-1.5" aria-hidden="true">
                {l.outline.slice(0, 6).map((b, i) => <span key={i} className="flex h-4 items-center justify-center rounded bg-white text-ink-soft"><Icon name={BLOCK_ICON[b] ?? "grid"} size={10} /></span>)}
              </span>
              <span className="min-w-0"><span className="block font-semibold text-brand">{tx(l.name, locale)}</span><span className="block text-xs text-ink-soft">{tx(l.description, locale)}</span></span>
            </label>
          ))}
        </div>
      )}

      {error && <p className="mt-3 text-sm font-semibold text-red-700" role="alert">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={onClose}>{t("Cancel")}</button>
        <button type="button" className="btn-primary" onClick={() => void create()} disabled={busy}><Icon name="add" size={16} />{busy ? t("Creating…") : t("Create page")}</button>
      </div>
    </Modal>
  );
}
