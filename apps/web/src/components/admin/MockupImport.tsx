"use client";

import { useState } from "react";
import Link from "next/link";
import { Icon } from "./AdminIcon";
import { Modal, useAdminUI } from "./ui";

const t = (s: string) => s; // marks interface text for the admin catalog
type Row = { title: string; desktop: File | null; mobile: File | null };
type Done = { id: string; slug: string; title: string; notes: string[]; draft: boolean };
type Slot = { blockId: string; path: (string | number)[]; box: number[] };

/** Cuts one box (fractions of the image) out of the mockup, as a JPEG photo or a PNG logo (browser only). */
async function cut(bitmap: ImageBitmap, box: number[], png: boolean): Promise<Blob | null> {
  const [x, y, w, h] = box;
  const sx = Math.round(x * bitmap.width), sy = Math.round(y * bitmap.height);
  const sw = Math.min(bitmap.width - sx, Math.round(w * bitmap.width)), sh = Math.min(bitmap.height - sy, Math.round(h * bitmap.height));
  if (sw < 8 || sh < 8) return null;
  const scale = Math.min(1, 2400 / sw);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));
  canvas.getContext("2d")!.drawImage(bitmap, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return new Promise((r) => canvas.toBlob((b) => r(b), png ? "image/png" : "image/jpeg", 0.9));
}

/** The photos (and the logo) the model located: cut out, saved in Media, then placed in the page and the design draft. */
async function placePhotos(file: File, pageId: string, slots: Slot[], logoBox: number[] | null, name: string): Promise<number> {
  if (!slots.length && !logoBox) return 0;
  const bitmap = await createImageBitmap(file);
  const upload = async (blob: Blob | null, n: string): Promise<string | null> => {
    if (!blob) return null;
    const fd = new FormData();
    fd.append("file", new File([blob], n, { type: blob.type }));
    fd.append("folder", "Mockups");
    const res = await fetch("/api/admin/media", { method: "POST", body: fd });
    const d = await res.json().catch(() => ({}));
    return res.ok && typeof d.item?.url === "string" ? d.item.url : null;
  };
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "mockup";
  const fills: { blockId: string; path: (string | number)[]; url: string }[] = [];
  for (let k = 0; k < Math.min(slots.length, 40); k++) {
    const url = await upload(await cut(bitmap, slots[k].box, false), `${base}-photo-${k + 1}.jpg`);
    if (url) fills.push({ blockId: slots[k].blockId, path: slots[k].path, url });
  }
  const logo = logoBox ? await upload(await cut(bitmap, logoBox, true), `${base}-logo.png`) : null;
  bitmap.close();
  if (!fills.length && !logo) return 0;
  const res = await fetch("/api/admin/ai/mockup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "images", pageId, fills, ...(logo ? { logo } : {}) }) });
  const d = await res.json().catch(() => ({}));
  return res.ok ? Number(d.filled) || 0 : 0;
}

/**
 * Build pages from mockups: one row per page (a desktop image, and a phone image when the mobile layout differs).
 * Each page becomes a draft; the first mockup's colours and fonts can become the design draft, and with several
 * pages their names become the drafted menu. Nothing goes live until you publish.
 */
export function MockupImport({ locale, onClose, onDone }: { locale: string; onClose: () => void; onDone: () => void }) {
  const ui = useAdminUI();
  const [rows, setRows] = useState<Row[]>([{ title: "", desktop: null, mobile: null }]);
  const [mode, setMode] = useState<"blocks" | "html">("blocks");
  const [design, setDesign] = useState(true);
  const [busy, setBusy] = useState<number | null>(null);
  const [cutting, setCutting] = useState(false);
  const [done, setDone] = useState<Done[]>([]);
  const [error, setError] = useState("");
  const set = (i: number, patch: Partial<Row>) => setRows((r) => r.map((row, k) => (k === i ? { ...row, ...patch } : row)));
  const ready = rows.every((r) => r.desktop) && busy === null;

  async function run() {
    setError("");
    const made: Done[] = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      setBusy(i);
      const fd = new FormData();
      fd.append("action", "page");
      fd.append("locale", locale);
      fd.append("mode", mode);
      // No name given: the page takes the heading the mockup shows (never the image's file name).
      fd.append("title", r.title || (i === 0 && rows.length > 1 ? "Home" : ""));
      if (i === 0 && rows.length > 1) fd.append("slug", "home");
      if (design && i === 0 && mode === "blocks") fd.append("design", "1");
      fd.append("desktop", r.desktop!);
      if (r.mobile) fd.append("mobile", r.mobile);
      const res = await fetch("/api/admin/ai/mockup", { method: "POST", body: fd });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { setError(`${r.title || r.desktop!.name}: ${d.error || t("The mockup could not be read")}`); break; }
      const notes: string[] = d.notes ?? [];
      const slots: Slot[] = Array.isArray(d.slots) ? d.slots : [];
      if (slots.length || d.logoBox) {
        setCutting(true);
        try {
          const placed = await placePhotos(r.desktop!, d.page.id, slots, Array.isArray(d.logoBox) ? d.logoBox : null, d.page.title || r.title);
          if (slots.length) notes.unshift(placed === slots.length ? t("Photos cut from the mockup and placed (in Media › Mockups): replace any that are not right.") : `${placed}/${slots.length} ${t("photos cut from the mockup and placed; choose the others in the editor.")}`);
        } catch {
          notes.unshift(t("The photos could not be cut from the mockup in this browser: choose them in the editor."));
        } finally { setCutting(false); }
      }
      made.push({ ...d.page, notes, draft: design && mode === "blocks" && i === 0 });
      setDone([...made]);
    }
    if (made.length > 1) {
      await fetch("/api/admin/ai/mockup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "menu", locale, pages: made.map((p) => ({ title: p.title, slug: p.slug })) }) });
    }
    setBusy(null);
    if (made.length) { ui.toast(t("Pages built from the mockups: they are drafts until you publish"), "success"); onDone(); }
  }

  return (
    <Modal title={t("Build from mockup")} onClose={busy === null ? onClose : () => undefined} wide>
      {done.length > 0 && busy === null ? (
        <div className="space-y-3">
          {done.map((p) => (
            <div key={p.id} className="rounded-lg border border-line p-3">
              <div className="flex items-center justify-between gap-2">
                <b data-no-translate>{p.title}</b>
                <Link className="btn-primary py-1 text-sm" href={`/${locale}/admin/pages/${p.id}${done.some((x) => x.draft) ? "?design=draft" : ""}`}><Icon name="edit" size={15} />{t("Open in the editor")}</Link>
              </div>
              {p.notes.length > 0 && <ul className="mt-2 list-disc space-y-1 ps-5 text-sm text-ink-soft">{p.notes.map((n, i) => <li key={i} data-no-translate>{n}</li>)}</ul>}
            </div>
          ))}
          {error && <p className="az-msg az-msg-error"><Icon name="error" size={16} />{error}</p>}
          <div className="flex justify-end"><button type="button" className="btn-secondary" onClick={onClose}>{t("Close")}</button></div>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-ink-soft">{t("Upload a design image of each page (a screenshot or an export from Figma, Canva or Photoshop). The AI reads its sections, text, colours and fonts and builds an editable page. Add a phone image if the mobile layout is different.")}</p>
          {rows.map((r, i) => (
            <fieldset key={i} className="grid gap-3 rounded-lg border border-line p-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end" disabled={busy !== null}>
              <label className="ed-field"><span className="ed-label">{t("Page name")}</span><input className="field" value={r.title} placeholder={i === 0 ? t("Home") : t("About")} onChange={(e) => set(i, { title: e.target.value })} /></label>
              <label className="ed-field"><span className="ed-label">{t("Desktop image")}</span><input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => set(i, { desktop: e.target.files?.[0] ?? null })} /></label>
              <label className="ed-field"><span className="ed-label">{t("Phone image (optional)")}</span><input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => set(i, { mobile: e.target.files?.[0] ?? null })} /></label>
              {rows.length > 1 && <button type="button" className="ed-icon ed-danger" aria-label={t("Remove this page")} title={t("Remove this page")} onClick={() => setRows((rs) => rs.filter((_, k) => k !== i))}><Icon name="trash" size={16} /></button>}
              {busy === i && <p className="text-sm font-semibold text-accent-dark sm:col-span-4">{cutting ? t("Cutting the photos out of the mockup…") : t("Reading the mockup and building the page… (about a minute)")}</p>}
              {busy !== null && busy > i && <p className="text-sm text-green-700 sm:col-span-4"><Icon name="ok" size={14} /> {t("Done")}</p>}
            </fieldset>
          ))}
          {rows.length < 10 && <button type="button" className="btn-secondary text-sm" disabled={busy !== null} onClick={() => setRows((r) => [...r, { title: "", desktop: null, mobile: null }])}><Icon name="add" size={15} />{t("Add another page")}</button>}
          <div className="ed-field">
            <span className="ed-label">{t("Result")}</span>
            <label className="ed-check"><input type="radio" name="mm" checked={mode === "blocks"} onChange={() => setMode("blocks")} /><span>{t("Editable blocks, recommended: every section can be changed in the visual editor")}</span></label>
            <label className="ed-check"><input type="radio" name="mm" checked={mode === "html"} onChange={() => setMode("html")} /><span>{t("Exact copy as HTML: closer to the image, edited as code")}</span></label>
          </div>
          {mode === "blocks" && <label className="ed-check"><input type="checkbox" checked={design} onChange={(e) => setDesign(e.target.checked)} /><span>{t("Use the mockup's colours, fonts, header and footer (as a design draft you publish in Appearance)")}</span></label>}
          {error && <p className="az-msg az-msg-error"><Icon name="error" size={16} />{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={onClose} disabled={busy !== null}>{t("Cancel")}</button>
            <button type="button" className="btn-primary" onClick={run} disabled={!ready}><Icon name="mockup" size={16} />{busy !== null ? t("Building…") : rows.length > 1 ? t("Build the pages") : t("Build the page")}</button>
          </div>
        </div>
      )}
    </Modal>
  );
}
