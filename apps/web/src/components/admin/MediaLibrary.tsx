"use client";

import { useMemo, useRef, useState } from "react";
import { useAdminLoad } from "./use-admin-load";
import { Icon } from "./AdminIcon";
import { useAdminUI } from "./ui";
import { useT } from "./i18n";
import type { MediaItem } from "@/lib/cms-types";
import { OPTIMIZE_MAX_SIDE, optimizeImage, sizeLabel } from "@/lib/image-optimize";

const OPTIMIZE_KEY = "ep-media-optimize";
const readOptimize = () => { try { return localStorage.getItem(OPTIMIZE_KEY) !== "0"; } catch { return true; } };

/* Media library in the Azure storage-browser pattern: folders on the left, a command bar, a sortable list or
   grid with multi-select, and a details pane on the right. Files live in R2; images are served resized as
   AVIF/WebP through the Cloudflare Images binding (?w=). */

type Kind = "all" | "image" | "video" | "audio" | "font";
type SortKey = "uploadedAt" | "name" | "size";

const fmtSize = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n ? `${Math.max(1, Math.round(n / 1024))} KB` : "0 KB");
const nameOf = (m: MediaItem) => m.title || m.filename;

export function MediaLibrary({ onPick }: { onPick?: (url: string) => void }) {
  const ui = useAdminUI();
  const t = useT();
  const [items, setItems] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [folder, setFolder] = useState<string | null>(null); // null = all
  const [extraFolders, setExtraFolders] = useState<string[]>([]);
  const [kind, setKind] = useState<Kind>("all");
  const [tag, setTag] = useState("");
  const [q, setQ] = useState("");
  const [semantic, setSemantic] = useState<MediaItem[] | null>(null);
  const [view, setView] = useState<"list" | "grid">(onPick ? "grid" : "list");
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "uploadedAt", desc: true });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // 4.0: photos made web-sized before upload (on by default, remembered per browser).
  const [optimize, setOptimize] = useState(readOptimize);
  const [saved, setSaved] = useState("");

  async function load(signal?: AbortSignal) {
    try {
      const res = await fetch("/api/admin/media", { signal });
      if (!res.ok) throw new Error();
      const { media } = await res.json();
      if (!signal?.aborted) setItems(media);
    } catch {
      if (!signal?.aborted) setError("Could not load media");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }
  useAdminLoad(load);

  const folders = useMemo(() => {
    const set = new Set<string>(extraFolders);
    for (const m of items) if (m.folder) { const parts = m.folder.split("/"); parts.forEach((_, i) => set.add(parts.slice(0, i + 1).join("/"))); }
    return [...set].sort();
  }, [items, extraFolders]);
  const tags = useMemo(() => [...new Set(items.flatMap((m) => m.tags ?? []))].sort(), [items]);
  const totalBytes = useMemo(() => items.reduce((n, m) => n + (m.size || 0), 0), [items]);

  const visible = useMemo(() => {
    const term = q.trim().toLowerCase();
    const base = semantic ?? items;
    const list = base.filter((m) =>
      (folder === null || (m.folder ?? "") === folder) &&
      (kind === "all" || (m.kind ?? "image") === kind) &&
      (!tag || (m.tags ?? []).includes(tag)) &&
      (semantic !== null || !term || [m.filename, m.title, m.alt, ...(m.tags ?? [])].some((v) => v?.toLowerCase().includes(term))));
    if (semantic) return list;
    const dir = sort.desc ? -1 : 1;
    return [...list].sort((a, b) => dir * (sort.key === "size" ? a.size - b.size : sort.key === "name" ? nameOf(a).localeCompare(nameOf(b)) : a.uploadedAt.localeCompare(b.uploadedAt)));
  }, [items, semantic, folder, kind, tag, q, sort]);
  const open = items.find((m) => m.id === openId) ?? null;

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setBusy("Uploading…"); setError(""); setSaved("");
    let before = 0, after = 0, resized = 0;
    for (const original of Array.from(files)) {
      const o = optimize ? await optimizeImage(original).catch(() => null) : null;
      const file = o?.file ?? original;
      if (o?.changed) { before += o.before; after += o.after; resized++; }
      const fd = new FormData();
      fd.append("file", file);
      if (folder) fd.append("folder", folder);
      const res = await fetch("/api/admin/media", { method: "POST", body: fd });
      const d = await res.json().catch(() => ({}));
      if (res.ok) setItems((prev) => [d.item, ...prev]);
      else setError(`${file.name}: ${d.error || "upload failed"}`);
    }
    if (resized) setSaved(`${resized} ${resized === 1 ? t("photo made web-sized") : t("photos made web-sized")}: ${sizeLabel(before)} → ${sizeLabel(after)}`);
    setBusy("");
    if (fileRef.current) fileRef.current.value = "";
  }

  async function patch(id: string, body: Partial<Pick<MediaItem, "title" | "alt" | "folder" | "tags">>) {
    const res = await fetch(`/api/admin/media/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await res.json().catch(() => ({}));
    if (res.ok) { setItems((prev) => prev.map((m) => (m.id === id ? d.item : m))); ui.toast("Saved", "success"); }
    else ui.toast(d.error || "Could not save", "error");
  }

  async function bulk(action: "move" | "tag" | "delete") {
    const ids = [...selected];
    if (!ids.length) return;
    let extra: Record<string, unknown> = {};
    if (action === "move") {
      const to = await ui.prompt({ title: `Move ${ids.length} item(s)`, message: "Folder path, e.g. brand/logos. Leave empty for the root.", label: "Folder", placeholder: folder ?? "", confirmLabel: "Move" });
      if (to === null || to === undefined) return;
      extra = { folder: to };
    } else if (action === "tag") {
      const t = await ui.prompt({ title: `Tag ${ids.length} item(s)`, message: "Comma-separated tags to add.", label: "Tags", placeholder: "hero, summer", confirmLabel: "Add tags" });
      if (!t) return;
      extra = { tags: t };
    } else if (!(await ui.confirm({ title: `Delete ${ids.length} item(s)?`, message: "The files are permanently removed from storage. Pages that use them will show a broken image.", confirmLabel: "Delete", danger: true }))) return;
    setBusy("Working…");
    const res = await fetch("/api/admin/media/bulk", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids, action, ...extra }) });
    const d = await res.json().catch(() => ({}));
    setBusy("");
    if (!res.ok) return ui.toast(d.error || "Action failed", "error");
    setSelected(new Set());
    if (action === "delete" && openId && ids.includes(openId)) setOpenId(null);
    await load();
    ui.toast(action === "delete" ? `Deleted ${d.deleted}` : `Updated ${d.updated}`, "success");
  }

  async function newFolder() {
    const name = await ui.prompt({ title: "New folder", message: folder ? `Created inside ${folder}.` : "Created at the root.", label: "Name", placeholder: "e.g. team", confirmLabel: "Create" });
    if (!name?.trim()) return;
    const path = [folder, name.trim().replace(/\//g, "-")].filter(Boolean).join("/");
    setExtraFolders((f) => [...f, path]);
    setFolder(path);
  }

  async function semanticSearch() {
    if (!q.trim()) { setSemantic(null); return; }
    setBusy("Searching…");
    const res = await fetch("/api/admin/media/search", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ q }) });
    const d = await res.json().catch(() => ({}));
    setBusy("");
    if (res.ok) { setSemantic(d.media); if (!d.semantic) ui.toast("Matched by name. Run 'Build search index' for search by meaning.", "info"); }
  }

  async function ai(path: string, body: object, done: (d: Record<string, unknown>) => void) {
    setBusy("Working…");
    try {
      const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (r.ok) done(d); else ui.toast((d.error as string) || "The AI action failed", "error");
    } finally { setBusy(""); }
  }
  async function genImage() {
    const prompt = await ui.prompt({ title: "Generate an image with AI", message: "Describe the image. It is added to this folder (free on Workers AI).", label: "Prompt", placeholder: "a sunlit modern studio, wide angle, photorealistic", confirmLabel: "Generate" });
    if (prompt) await ai("/api/admin/ai/image", { prompt }, async (d) => {
      const item = d.item as MediaItem;
      setItems((p) => [item, ...p]);
      if (folder) await patch(item.id, { folder });
    });
  }

  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allOn = visible.length > 0 && visible.every((m) => selected.has(m.id));
  const sortBy = (key: SortKey) => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key !== "name" }));
  const thumb = (m: MediaItem, cls: string) => m.kind === "video" ? <span className={`az-thumb ${cls}`}><Icon name="document" size={18} /></span>
    : m.kind === "audio" ? <span className={`az-thumb ${cls}`}><Icon name="megaphone" size={18} /></span>
    : m.kind === "font" ? <span className={`az-thumb ${cls}`}><Icon name="text" size={18} /></span>
    // eslint-disable-next-line @next/next/no-img-element
    : <img className={`az-thumb ${cls}`} src={`${m.url}?w=320`} alt={m.alt || ""} loading="lazy" />;

  return (
    <div className="az-media" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); upload(e.dataTransfer.files); }}>
      <div className="az-cmdbar az-cmdbar-inline" role="toolbar" aria-label="Media commands">
        <button type="button" onClick={() => fileRef.current?.click()}><Icon name="upload" size={16} />{t("Upload")}</button>
        <button type="button" onClick={genImage}><Icon name="sparkle" size={16} />{t("Generate image")}</button>
        <button type="button" onClick={newFolder}><Icon name="folder" size={16} />{t("New folder")}</button>
        <span className="az-sep" />
        <button type="button" disabled={!selected.size} onClick={() => bulk("move")}><Icon name="arrow-right" size={16} />{t("Move")}</button>
        <button type="button" disabled={!selected.size} onClick={() => bulk("tag")}><Icon name="tag" size={16} />{t("Tag")}</button>
        <button type="button" disabled={!selected.size} onClick={() => bulk("delete")}><Icon name="trash" size={16} />{t("Delete")}</button>
        <span className="az-sep" />
        <button type="button" onClick={() => load()}><Icon name="refresh" size={16} />{t("Refresh")}</button>
        <button type="button" onClick={async () => { await ai("/api/admin/media/reindex", {}, (d) => ui.toast(`Indexed ${d.indexed} item(s)`, "success")); }}><Icon name="search" size={16} />{t("Build search index")}</button>
        <span className="az-grow" />
        <label className="az-check-inline" title={t("Photos larger than 2560 px are resized and saved as WebP before upload. Camera details such as the location are removed.")}>
          <input type="checkbox" checked={optimize} onChange={(e) => { setOptimize(e.target.checked); try { localStorage.setItem(OPTIMIZE_KEY, e.target.checked ? "1" : "0"); } catch { /* private window */ } }} />
          <span>{t("Web-sized photos")} <small data-no-translate>({OPTIMIZE_MAX_SIDE} px, WebP)</small></span>
        </label>
        <div className="az-seg" role="group" aria-label="View">
          <button type="button" aria-pressed={view === "list"} onClick={() => setView("list")} title="List"><Icon name="list" size={16} /></button>
          <button type="button" aria-pressed={view === "grid"} onClick={() => setView("grid")} title="Tiles"><Icon name="grid" size={16} /></button>
        </div>
        <input ref={fileRef} type="file" accept="image/*,video/*,audio/*,.svg,.woff2,.woff,.ttf,.otf" multiple hidden onChange={(e) => upload(e.target.files)} />
      </div>

      <div className="az-media-body">
        <aside className="az-folders" aria-label="Folders">
          <button type="button" aria-current={folder === null || undefined} onClick={() => setFolder(null)}><Icon name="grid" size={16} />{t("All media")}<em>{items.length}</em></button>
          <button type="button" aria-current={folder === "" || undefined} onClick={() => setFolder("")}><Icon name="folder" size={16} />{t("Root")}<em>{items.filter((m) => !m.folder).length}</em></button>
          {folders.map((f) => (
            <button key={f} type="button" style={{ paddingLeft: 10 + 14 * (f.split("/").length - 1) }} aria-current={folder === f || undefined} onClick={() => setFolder(f)}>
              <Icon name="folder" size={16} />{f.split("/").pop()}<em>{items.filter((m) => m.folder === f).length}</em>
            </button>
          ))}
          <p className="az-usage">{items.length} files · {fmtSize(totalBytes)} in R2</p>
        </aside>

        <section className="az-media-main">
          <div className="az-filters">
            <label className="az-searchbox"><Icon name="search" size={16} />
              <input value={q} placeholder={t("Filter by name, alt text or tag; Enter searches by meaning")} onChange={(e) => { setQ(e.target.value); if (semantic) setSemantic(null); }} onKeyDown={(e) => e.key === "Enter" && semanticSearch()} />
            </label>
            <select className="field az-small" aria-label="Type" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
              <option value="all">{t("All types")}</option><option value="image">{t("Images")}</option><option value="video">{t("Video")}</option><option value="audio">{t("Audio")}</option><option value="font">{t("Fonts")}</option>
            </select>
            <select className="field az-small" aria-label="Tag" value={tag} onChange={(e) => setTag(e.target.value)}>
              <option value="">{t("All tags")}</option>{tags.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            {busy && <span className="az-busy">{busy}</span>}
          </div>
          {error && <p className="az-msg az-msg-error"><Icon name="error" size={16} />{error}</p>}
          {saved && <p className="az-msg az-msg-ok" role="status"><Icon name="ok" size={16} /><span data-no-translate>{saved}</span></p>}

          {loading ? <p className="az-empty">{t("Loading…")}</p> : visible.length === 0 ? (
            <div className="az-empty"><Icon name="image" size={32} /><p>{t(items.length ? "Nothing matches these filters." : "No media yet. Drop files here or choose Upload.")}</p></div>
          ) : view === "list" ? (
            <div className="az-grid-wrap">
              <table className="az-table">
                <thead><tr>
                  <th className="az-check"><input type="checkbox" aria-label="Select all" checked={allOn} onChange={() => setSelected(allOn ? new Set() : new Set(visible.map((m) => m.id)))} /></th>
                  <th><button type="button" onClick={() => sortBy("name")}>{t("Name")}{sort.key === "name" ? (sort.desc ? " ↓" : " ↑") : ""}</button></th>
                  <th>{t("Folder")}</th><th>{t("Type")}</th>
                  <th><button type="button" onClick={() => sortBy("size")}>{t("Size")}{sort.key === "size" ? (sort.desc ? " ↓" : " ↑") : ""}</button></th>
                  <th><button type="button" onClick={() => sortBy("uploadedAt")}>{t("Uploaded")}{sort.key === "uploadedAt" ? (sort.desc ? " ↓" : " ↑") : ""}</button></th>
                  <th>{t("Tags")}</th>{onPick && <th />}
                </tr></thead>
                <tbody>{visible.map((m) => (
                  <tr key={m.id} aria-selected={selected.has(m.id)} data-open={openId === m.id || undefined}>
                    <td className="az-check"><input type="checkbox" aria-label={`Select ${nameOf(m)}`} checked={selected.has(m.id)} onChange={() => toggle(m.id)} /></td>
                    <td><button type="button" className="az-namecell" onClick={() => setOpenId(m.id)}>{thumb(m, "az-thumb-sm")}<span>{nameOf(m)}</span></button></td>
                    <td>{m.folder || "—"}</td><td>{m.kind ?? "image"}</td><td>{fmtSize(m.size)}</td>
                    <td>{new Date(m.uploadedAt).toLocaleDateString()}</td>
                    <td>{(m.tags ?? []).map((t) => <span key={t} className="az-tag">{t}</span>)}</td>
                    {onPick && <td>{(m.kind ?? "image") === "image" && <button type="button" className="btn-primary" onClick={() => onPick(m.url)}>Use</button>}</td>}
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : (
            <div className="az-tiles">{visible.map((m) => (
              <div key={m.id} className="az-tile" data-on={selected.has(m.id) || undefined}>
                <input type="checkbox" aria-label={`Select ${nameOf(m)}`} checked={selected.has(m.id)} onChange={() => toggle(m.id)} />
                <button type="button" onClick={() => (onPick && (m.kind ?? "image") === "image" ? onPick(m.url) : setOpenId(m.id))}>{thumb(m, "az-thumb-lg")}<span>{nameOf(m)}</span></button>
              </div>
            ))}</div>
          )}
        </section>

        {open && (
          <aside className="az-blade" aria-label="Details">
            <header><h2>{nameOf(open)}</h2><button type="button" className="az-hbtn-dark" aria-label="Close details" onClick={() => setOpenId(null)}><Icon name="x" size={18} /></button></header>
            <div className="az-blade-body">
              {open.kind === "video" ? <video src={open.url} controls className="az-preview" /> : open.kind === "audio" ? <audio src={open.url} controls className="w-full" /> :
                open.kind === "font" ? <p className="az-preview grid place-items-center text-sm text-ink-soft">{t("Font file: choose it in Appearance › Fonts.")}</p> :
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`${open.url}?w=640`} alt={open.alt || ""} className="az-preview" />}
              <dl className="az-props">
                <div><dt>{t("File")}</dt><dd>{open.filename}</dd></div>
                <div><dt>{t("Size")}</dt><dd>{fmtSize(open.size)}</dd></div>
                <div><dt>{t("Uploaded")}</dt><dd>{new Date(open.uploadedAt).toLocaleString()}</dd></div>
                <div><dt>{t("URL")}</dt><dd><button type="button" className="az-link" onClick={() => { navigator.clipboard?.writeText(location.origin + open.url); ui.toast("URL copied", "success"); }}>{open.url} <Icon name="copy" size={14} /></button></dd></div>
              </dl>
              <MediaForm key={open.id} item={open} folders={folders} onSave={(b) => patch(open.id, b)} />
              <div className="az-blade-actions">
                {(open.kind ?? "image") === "image" && <>
                  <button type="button" className="btn-secondary" onClick={() => ai("/api/admin/ai/alt", { id: open.id }, (d) => setItems((p) => p.map((m) => m.id === open.id ? { ...m, alt: d.alt as string } : m)))}><Icon name="sparkle" size={16} />{t("Write alt text")}</button>
                  <button type="button" className="btn-secondary" onClick={() => ai("/api/admin/ai/image-ops", { id: open.id, op: "remove-bg" }, (d) => setItems((p) => [d.item as MediaItem, ...p]))}>{t("Remove background")}</button>
                  <button type="button" className="btn-secondary" onClick={() => ai("/api/admin/ai/image-ops", { id: open.id, op: "upscale" }, (d) => setItems((p) => [d.item as MediaItem, ...p]))}>{t("Upscale 2×")}</button>
                </>}
                {open.kind !== "image" && open.kind && <button type="button" className="btn-secondary" onClick={() => ai("/api/admin/ai/transcribe", { id: open.id }, (d) => setItems((p) => p.map((m) => m.id === open.id ? { ...m, alt: d.text as string } : m)))}>{t("Transcribe")}</button>}
                {onPick && (open.kind ?? "image") === "image" && <button type="button" className="btn-primary" onClick={() => onPick(open.url)}>{t("Use this image")}</button>}
                <button type="button" className="btn-secondary az-danger" onClick={() => { setSelected(new Set([open.id])); void bulk("delete"); }}><Icon name="trash" size={16} />{t("Delete")}</button>
              </div>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

function MediaForm({ item, folders, onSave }: { item: MediaItem; folders: string[]; onSave: (b: { title: string; alt: string; folder: string; tags: string[] }) => void }) {
  const [title, setTitle] = useState(item.title ?? "");
  const [alt, setAlt] = useState(item.alt ?? "");
  const [folder, setFolder] = useState(item.folder ?? "");
  const [tags, setTags] = useState((item.tags ?? []).join(", "));
  return (
    <form className="az-form" onSubmit={(e) => { e.preventDefault(); onSave({ title, alt, folder, tags: tags.split(",").map((t) => t.trim()).filter(Boolean) }); }}>
      <label>Title<input className="field" value={title} placeholder={item.filename} onChange={(e) => setTitle(e.target.value)} /></label>
      <label>{(item.kind ?? "image") === "image" ? "Alt text" : "Transcript"}<textarea className="field" rows={3} value={alt} onChange={(e) => setAlt(e.target.value)} /></label>
      <label>Folder<input className="field" list="az-folders" value={folder} placeholder="root" onChange={(e) => setFolder(e.target.value)} /></label>
      <datalist id="az-folders">{folders.map((f) => <option key={f} value={f} />)}</datalist>
      <label>Tags<input className="field" value={tags} placeholder="hero, team" onChange={(e) => setTags(e.target.value)} /></label>
      <button type="submit" className="btn-primary">Save</button>
    </form>
  );
}
