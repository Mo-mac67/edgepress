"use client";

import { useEffect, useState } from "react";
import { useAdminLoad } from "./use-admin-load";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "./AdminIcon";
import { MediaLibrary } from "./MediaLibrary";
import { CodeEditor } from "./CodeEditor";
import { MockupImport } from "./MockupImport";
import { NewPageDialog } from "./NewPageDialog";
import { TemplateLibrary, TemplatePendingBar } from "./TemplateLibrary";
import { MediaField } from "./MediaField";
import { useAdminUI } from "./ui";
import { isLocale, type Locale } from "@/i18n/config";
import type { Localized, NavItem, Page, Post, SiteSettings } from "@/lib/cms-types";

const uid = () => Math.random().toString(36).slice(2, 10);
const slugify = (s: string) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

// ─── Pages ──────────────────────────────────────────────
type WpJobView = {
  id: string;
  stage: "content" | "review" | "media" | "rewrite" | "done" | "failed";
  siteUrl?: string;
  running: boolean;
  progress: number;
  error?: string;
  media: { total: number; done: number; failed: number };
  summary: {
    pages: { created: number; replaced: number; skipped: number }; posts: { created: number; replaced: number; skipped: number };
    custom: { types: number; entries: number }; converted: { blocks: number; html: number }; redirects: { created: number };
    collisions: { pages: string[]; posts: string[] };
  };
};
const SiteTextField = ({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) => (
  <label className="block"><span className="mb-1 block text-sm font-medium text-ink">{label}</span><input className="field" value={value} onChange={(e) => onChange(e.target.value)} /></label>
);

export function PagesPanel({ locale, isOwner = true }: { locale: Locale; isOwner?: boolean }) {
  const router = useRouter();
  const ui = useAdminUI();
  const [pages, setPages] = useState<Page[]>([]);
  const [err, setErr] = useState("");
  const [dragging, setDragging] = useState(false);
  const [importing, setImporting] = useState(false);
  const [showTrash, setShowTrash] = useState(false);
  const [wpJob, setWpJob] = useState<WpJobView | null>(null);
  const [mockupOpen, setMockupOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [templatesKey, setTemplatesKey] = useState(0);

  // An import left running (tab closed, or started on another device) shows up here to continue or stop.
  useEffect(() => {
    if (!isOwner) return;
    const ctrl = new AbortController();
    fetch("/api/admin/import-wordpress?job=1", { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.job && d.job.stage !== "done") setWpJob(d.job); })
      .catch(() => {});
    return () => ctrl.abort();
  }, [isOwner]);

  async function load(signal?: AbortSignal) {
    const res = await fetch("/api/admin/pages", { signal });
    if (signal?.aborted) return;
    if (!res.ok) return;
    const { pages } = await res.json();
    if (!signal?.aborted) setPages(pages);
  }
  useAdminLoad(load);

  async function createPage(payload: { title: string; slug: string; rawHtml?: string }) {
    const res = await fetch("/api/admin/pages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (res.ok) router.push(`/${locale}/admin/pages/${data.page.id}`);
    else setErr(data.error || "Failed");
  }

  /** 4.0: New page opens a dialog: a title, and a blank page, a copy of a page or a ready layout to start from. */
  function create() { setNewOpen(true); }

  /** Blank Custom-HTML page — the fastest path to a fully bespoke page (paste
   *  your own HTML, edit the source directly). Better than AI import when you
   *  want pixel control. */
  async function createHtmlPage() {
    const title = await ui.prompt({
      title: "New blank HTML page",
      message: "Starts an empty page in Custom HTML mode — write or paste your own HTML, full control.",
      label: "Page title",
      placeholder: "e.g. Landing",
      confirmLabel: "Create HTML page",
      validate: (v) => (v.trim() ? null : "Enter a title"),
    });
    if (!title) return;
    await createPage({ title, slug: slugify(title), rawHtml: "<section>\n  <h1>New page</h1>\n  <p>Write your HTML here.</p>\n</section>" });
  }

  /**
   * Calls an import endpoint with the hosts approved so far. EdgePress reads only addresses the owner approves:
   * when the site (or an address it redirects to) is not approved yet, ask once for that host and try again.
   */
  async function postApproved(endpoint: string, payload: Record<string, unknown>, approved: string[]): Promise<{ res: Response; d: Record<string, unknown> & { error?: string } }> {
    for (let i = 0; ; i++) {
      const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, approveHosts: approved }) });
      const d = await res.json().catch(() => ({}));
      const host = typeof d.needsApproval === "string" ? d.needsApproval : "";
      if (res.status === 403 && host && i < 4 && !approved.includes(host) && await ui.confirm({ title: "Allow this site?", message: `EdgePress may read pages only from addresses you approve. Read ${host} for this import?`, confirmLabel: "Allow and import" })) { approved.push(host); continue; }
      return { res, d };
    }
  }

  async function importFromUrl() {
    const url = await ui.prompt({ title: "Import from a URL", message: "EdgePress will read the page and rebuild it as an editable draft.", label: "Page URL", placeholder: "https://example.com/about", confirmLabel: "Import", validate: (v) => (/^https?:\/\//.test(v) ? null : "Enter a full URL") });
    if (!url) return;
    setImporting(true);
    ui.toast("Reading and rebuilding the page…");
    try {
      const { res, d } = await postApproved("/api/admin/ai/import-url", { url, locale }, []);
      if (res.ok) {
        ui.toast("Imported as a draft", "success");
        router.push(`/${locale}/admin/pages/${(d.page as { id: string }).id}`);
      } else setErr(d.error || "Import failed");
    } finally {
      setImporting(false);
    }
  }

  async function importWholeSite() {
    const url = await ui.prompt({
      title: "Import a whole site",
      message: "EdgePress reads the site's sitemap.xml and rebuilds every page as an editable draft. Runs in batches — leave this tab open.",
      label: "Site URL",
      placeholder: "https://your-old-site.com",
      confirmLabel: "Import site",
      validate: (v) => (/^https?:\/\//.test(v) ? null : "Enter a full URL"),
    });
    if (!url) return;
    setImporting(true);
    try {
      let done = false;
      let importedTotal = 0;
      const approved: string[] = [];
      for (let round = 0; round < 30 && !done; round++) {
        const { res, d } = await postApproved("/api/admin/ai/import-site", { url, locale }, approved);
        if (!res.ok) { setErr(d.error || "Site import failed"); ui.toast(d.error || "Site import failed", "error"); return; }
        importedTotal += Number(d.imported) || 0;
        done = d.done === true;
        if (!done) ui.toast(`Imported ${importedTotal} page(s)… ${d.remaining} to go`);
      }
      ui.toast(`Site imported — ${importedTotal} draft page(s) ready for review`, "success");
      load();
    } finally {
      setImporting(false);
    }
  }

  /**
   * WordPress migration. Inspects first and asks before writing, because an import that silently skips the
   * pages someone came here to move is worse than one that refuses. The file is uploaded once; the server keeps
   * it as a job and continues step by step (and every 15 minutes on its own if this tab is closed).
   */
  async function importWordPress(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const send = async (action: string, extra: Record<string, string> = {}) => {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("action", action);
      for (const [k, v] of Object.entries(extra)) fd.append(k, v);
      const res = await fetch("/api/admin/import-wordpress", { method: "POST", body: fd });
      return { ok: res.ok, data: await res.json().catch(() => ({})) };
    };

    setImporting(true);
    try {
      const look = await send("inspect");
      if (!look.ok) { setErr(look.data.error || "Could not read that export"); ui.toast(look.data.error || "Could not read that export", "error"); return; }
      const p = look.data as { pages: number; posts: number; attachments: number; redirects: number; siteUrl?: string; custom?: Record<string, number>; mediaHosts?: string[] };
      const customList = Object.entries(p.custom ?? {}).map(([t, n]) => `${n} ${t}`).join(", ");
      if (wpJob && (wpJob.stage === "content" || wpJob.stage === "review" || wpJob.stage === "media" || wpJob.stage === "rewrite")
        && !(await ui.confirm({ title: "Start a new import?", message: "An earlier WordPress import has not finished. Starting this one stops it (what it already imported stays).", confirmLabel: "Start new import" }))) return;

      const go = await ui.confirm({
        title: "Import this WordPress site?",
        message:
          `Found ${p.pages} page(s), ${p.posts} post(s)${customList ? `, ${customList} (as content types)` : ""} and ${p.attachments} media file(s)` +
          `${p.siteUrl ? ` from ${p.siteUrl}` : ""}. ` +
          `${p.mediaHosts?.length ? `Media files are downloaded from ${p.mediaHosts.join(", ")}. ` : ""}` +
          `Everything arrives as a draft for you to review; block-editor pages become editable blocks. ` +
          `${p.redirects} redirect(s) will be created so the old URLs keep working once each page is published. ` +
          `Existing pages with the same address are kept until you decide. The import continues on the server if you close this tab.`,
        confirmLabel: "Import as drafts",
      });
      if (!go) return;
      const started = await send("start");
      if (!started.ok) { setErr(started.data.error || "Import failed"); ui.toast(started.data.error || "Import failed", "error"); return; }
      setWpJob(started.data.job);
    } finally {
      setImporting(false);
    }
    await driveWpJob();
  }

  /** Runs import steps until the job finishes, asks about slugs that already existed, then offers the report. */
  async function driveWpJob() {
    const post = async (body: Record<string, unknown>) => {
      const res = await fetch("/api/admin/import-wordpress", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Import step failed");
      return data.job as WpJobView | null;
    };
    setImporting(true);
    let job: WpJobView | null = null;
    let failures = 0;
    try {
      for (let round = 0; round < 20000; round++) {
        try {
          job = await post({ action: "step" });
        } catch (error) {
          if (++failures >= 5) { ui.toast(`${error instanceof Error ? error.message : "Import step failed"}. The import continues on the server every 15 minutes; use Continue to speed it up.`, "error"); return; }
          await new Promise((r) => setTimeout(r, 3000));
          continue;
        }
        setWpJob(job);
        if (!job || job.stage === "done" || job.stage === "failed") break;
        if (job.stage === "review") {
          const clashed = [...job.summary.collisions.pages, ...job.summary.collisions.posts];
          const replace = await ui.confirm({
            title: "Some addresses were already taken",
            message: `Kept your existing version of: ${clashed.slice(0, 8).join(", ")}${clashed.length > 8 ? `, +${clashed.length - 8} more` : ""}. Replace them with the WordPress content instead? Live pages are sent for approval rather than taken offline.`,
            confirmLabel: "Replace them",
            cancelLabel: "Keep mine",
          });
          job = await post({ action: "resolve", replace });
          setWpJob(job);
          load();
          continue;
        }
        if (job.error) {
          if (++failures >= 5) { ui.toast(`${job.error}. The import continues on the server every 15 minutes.`, "error"); return; }
          await new Promise((r) => setTimeout(r, 3000));
        } else failures = 0;
        // Another tab or the scheduler holds this step: wait for it.
        if (job.running) await new Promise((r) => setTimeout(r, 4000));
      }
    } finally {
      setImporting(false);
    }
    load();
    if (job?.stage === "failed") { setErr(job.error || "Import stopped"); return; }
    if (job?.stage !== "done") return;
    const s = job.summary;
    ui.toast(`Imported ${s.pages.created + s.pages.replaced} page(s) (${s.converted.blocks} as editable blocks), ${s.posts.created + s.posts.replaced} post(s)${s.custom.entries ? `, ${s.custom.entries} custom item(s)` : ""}, ${job.media.done - job.media.failed} media file(s); ${s.redirects.created} redirect(s)`, "success");
    if (await ui.confirm({ title: "Import finished", message: "Everything is a draft until you publish it. Download the report of what was not imported or was simplified (plugin blocks, shortcodes, shop products, custom fields, files that could not be downloaded)?", confirmLabel: "Download report" })) {
      const a = document.createElement("a");
      a.href = "/api/admin/import-wordpress";
      a.download = "wordpress-import-report.csv";
      a.click();
    }
  }

  async function stopWpJob() {
    if (!(await ui.confirm({ title: "Stop the WordPress import?", message: "What was imported so far stays. You can start it again with the same file, and files already downloaded are kept.", confirmLabel: "Stop import", danger: true }))) return;
    const res = await fetch("/api/admin/import-wordpress", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "cancel" }) });
    const d = await res.json().catch(() => ({}));
    setWpJob(d.job ?? null);
  }

  /**
   * A website template as a ZIP (HTML, CSS, images, fonts). Read here in the browser; files are uploaded one
   * by one and every .html file becomes a draft page that keeps the template's design.
   */
  async function importTemplateZip(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setImporting(true);
    setErr("");
    try {
      const { planTemplate, buildPageHtml, rewriteCss, textOfBytes } = await import("@/lib/template-zip");
      let plan;
      try {
        plan = await planTemplate(new Uint8Array(await file.arrayBuffer()), file.name);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Could not read that ZIP";
        setErr(message); ui.toast(message, "error"); return;
      }
      const media = plan.assets.filter((a) => a.kind === "media").length;
      const go = await ui.confirm({
        title: "Import this template?",
        message:
          `Found ${plan.pages.length} page(s) and ${plan.assets.length} file(s) (${media} image/video, ${plan.assets.length - media} styles, fonts and icons). ` +
          `Every page arrives as a draft that keeps the template's own design; links between them are kept. ` +
          (plan.pages.some((p) => p.home) ? "Its index.html becomes your home page's working copy (the live home page stays until you publish). " : "") +
          (plan.pages.some((p) => p.forms?.some((f) => f.fields.length)) ? "Its forms become EdgePress forms (answers arrive in Forms). " : "") +
          "Old addresses such as about.html lead to the new pages. " +
          (plan.skipped.length ? `Not imported: ${plan.skipped.length} file(s) (scripts, server code and similar; you get a list at the end). ` : ""),
        confirmLabel: "Import as drafts",
      });
      if (!go) return;

      const notes = [...plan.skipped];
      const urls = new Map<string, string>();
      const upload = async (a: (typeof plan.assets)[number], bytes: Uint8Array) => {
        const fd = new FormData();
        const name = a.path.split("/").pop() || "file";
        fd.append("file", new File([bytes as BlobPart], name));
        let res: Response;
        if (a.kind === "media") { fd.append("folder", plan.name); res = await fetch("/api/admin/media", { method: "POST", body: fd }); }
        else { fd.append("action", "asset"); res = await fetch("/api/admin/import-template", { method: "POST", body: fd }); }
        const d = await res.json().catch(() => ({}));
        if (!res.ok) { notes.push({ path: a.path, reason: `not uploaded: ${d.error || res.status}` }); return; }
        urls.set(a.path, a.kind === "media" ? d.item.url : d.url);
      };
      const first = plan.assets.filter((a) => a.kind !== "style");
      const styles = plan.assets.filter((a) => a.kind === "style");
      let done = 0;
      for (let i = 0; i < first.length; i += 4) {
        await Promise.all(first.slice(i, i + 4).map((a) => upload(a, a.bytes)));
        done = Math.min(first.length, i + 4);
        if (done % 20 === 0) ui.toast(`Uploading files… ${done} of ${plan.assets.length}`);
      }
      // Stylesheets last, in dependency order, with the paths inside them pointing at the uploaded files.
      for (const s of styles) await upload(s, new TextEncoder().encode(rewriteCss(textOfBytes(s.bytes), s.path, urls, notes)));

      let pages = plan.pages.map((p) => ({ title: p.title, slug: p.slug, html: buildPageHtml(plan, p, urls, notes), home: !!p.home, description: p.description, forms: p.forms, path: p.path }));
      // 3.8: pictures the template loads from other sites can be copied into Media (hosts approved for this import).
      const external = [...new Set(pages.flatMap((p) => [...p.html.matchAll(/(?:src|poster|data-src)=["'](https:\/\/[^"']+\.(?:jpe?g|png|gif|webp|avif|svg)(?:\?[^"']*)?)["']|url\(\s*["']?(https:\/\/[^"')]+\.(?:jpe?g|png|gif|webp|avif|svg|woff2?)(?:\?[^"')]*)?)["']?\s*\)/gi)].map((m) => m[1] ?? m[2])))].slice(0, 300);
      const hosts = [...new Set(external.map((u) => new URL(u).hostname))];
      if (external.length && await ui.confirm({ title: "Copy pictures from other sites?", message: `The template loads ${external.length} picture(s) or font(s) from ${hosts.slice(0, 6).join(", ")}${hosts.length > 6 ? "…" : ""}. Copy them into your Media library, so the pages do not depend on those sites?`, confirmLabel: "Copy them", cancelLabel: "Keep the links" })) {
        const post = async (url: string, body: unknown) => { const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`); return d; };
        const { job } = await post("/api/admin/studio/jobs", { action: "create", kind: "template", title: `Template: ${plan.name}`, source: hosts.join(", ") });
        await post("/api/admin/studio/jobs", { action: "update", id: job.id, patch: { approvedHosts: hosts } });
        const copied = new Map<string, string>();
        for (let i = 0; i < external.length; i += 4) {
          await Promise.all(external.slice(i, i + 4).map(async (u) => { try { copied.set(u, (await post("/api/admin/studio/clone/asset", { jobId: job.id, url: u, folder: plan.name })).url); } catch (e) { notes.push({ path: u, reason: `not copied: ${(e as Error).message}` }); } }));
          if (i % 40 === 0) ui.toast(`Copying pictures… ${Math.min(external.length, i + 4)} of ${external.length}`);
        }
        const { rewriteUrls } = await import("@/lib/clone/html");
        pages = pages.map((p) => ({ ...p, html: rewriteUrls(p.html, copied) }));
        await post("/api/admin/studio/jobs", { action: "update", id: job.id, patch: { status: "done", notes: [`${copied.size} of ${external.length} file(s) copied to Media`] } }).catch(() => {});
      }
      const res = await fetch("/api/admin/import-template", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "pages", locale, name: plan.name, pages }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { setErr(d.error || "Import failed"); ui.toast(d.error || "Import failed", "error"); return; }
      await load();
      ui.toast(`Imported ${d.pages.length} page(s) and ${urls.size} file(s)${d.forms?.length ? `, ${d.forms.length} form(s)` : ""}${d.redirects ? `, ${d.redirects} redirect(s)` : ""}${d.pages.some((p: { home?: boolean }) => p.home) ? ". The home page has a new working copy: open it to review and publish" : ""}`, "success");
      if (notes.length && await ui.confirm({ title: "Template imported", message: `${notes.length} note(s): files not imported, missing files the pages refer to, and scripts that do not run. Download the list?`, confirmLabel: "Download list" })) {
        const csv = ["file,note", ...notes.map((n) => [n.path, n.reason].map((v) => `"${v.replace(/"/g, '""')}"`).join(","))].join("\r\n");
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
        a.download = `${plan.name}-import-notes.csv`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      }
    } finally {
      setImporting(false);
    }
  }

  async function generateWithAI() {
    const prompt = await ui.prompt({
      title: "Generate a page with AI",
      message: "Describe the page you want. EdgePress will build a full draft you can refine.",
      label: "Describe the page",
      placeholder: "e.g. A landing page for a boutique coffee roaster with our story, products and a contact form",
      confirmLabel: "Generate",
      validate: (v) => (v.trim().length > 8 ? null : "Add a bit more detail"),
    });
    if (!prompt) return;
    setImporting(true);
    ui.toast("Generating your page…");
    try {
      const res = await fetch("/api/admin/ai/generate-page", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, locale }),
      });
      const d = await res.json();
      if (res.ok) {
        ui.toast("Draft page created", "success");
        router.push(`/${locale}/admin/pages/${d.page.id}`);
      } else setErr(d.error || "Generation failed");
    } finally {
      setImporting(false);
    }
  }

  async function importHtml(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    if (!/\.html?$/i.test(file.name)) {
      setErr("Drop a .html file");
      return;
    }
    setImporting(true);
    setErr("");
    try {
      const rawHtml = await file.text();
      const guess = file.name.replace(/\.html?$/i, "");
      const title = await ui.prompt({ title: "Import HTML page", label: "Page title", defaultValue: guess.replace(/[-_]+/g, " "), confirmLabel: "Import" });
      if (!title) return;
      await createPage({ title, slug: slugify(title || guess), rawHtml });
    } finally {
      setImporting(false);
      setDragging(false);
    }
  }

  /** Imports tools/template-importer output: theme + block pages + contact. */
  async function importJson(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    setImporting(true);
    setErr("");
    try {
      const data = JSON.parse(await file.text());
      const applyNav =
        Array.isArray(data.nav) && data.nav.length > 0
          ? await ui.confirm({ title: "Replace the menu too?", message: "The imported template includes a navigation menu. Replace your current site menu with it?", confirmLabel: "Replace menu", cancelLabel: "Keep mine" })
          : false;
      const res = await fetch("/api/admin/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...data, applyNav }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Import failed");
      ui.toast(
        `Imported ${d.imported.pages.length} page(s) as drafts${d.imported.theme ? "; the design waits in Appearance as a draft" : ""}${d.imported.nav ? " + menu" : ""}.`,
        "success",
      );
      await load();
      router.refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Import failed");
      ui.toast("Import failed", "error");
    } finally {
      setImporting(false);
    }
  }

  async function remove(id: string, title: string) {
    if (!(await ui.confirm({ title: "Move to Trash?", message: `“${title}” is hidden from the site but can be restored from the Trash.`, confirmLabel: "Move to Trash" }))) return;
    await fetch(`/api/admin/pages/${id}`, { method: "DELETE" });
    ui.toast("Moved to Trash", "success");
    load();
  }

  async function restore(id: string) {
    await fetch(`/api/admin/pages/${id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ trashed: false }) });
    ui.toast("Restored", "success");
    load();
  }

  async function deleteForever(id: string, title: string) {
    if (!(await ui.confirm({ title: "Delete forever?", message: `“${title}” will be permanently removed. This cannot be undone.`, confirmLabel: "Delete forever", danger: true }))) return;
    await fetch(`/api/admin/pages/${id}?force=1`, { method: "DELETE" });
    ui.toast("Deleted forever", "success");
    load();
  }

  async function duplicate(id: string) {
    const res = await fetch(`/api/admin/pages/${id}/duplicate`, { method: "POST" });
    const d = await res.json().catch(() => ({}));
    if (res.ok) {
      ui.toast("Duplicated as a draft", "success");
      router.push(`/${locale}/admin/pages/${d.page.id}`);
    } else ui.toast(d.error || "Duplicate failed", "error");
  }

  /** One-click publish/unpublish straight from the list — no need to open the
   *  editor. Clears any schedule so the toggle is authoritative. */
  async function togglePublish(p: Page) {
    const next = p.status === "published" ? "draft" : "published";
    // Publishing from the list publishes the working copy too (3.7); unpublishing keeps it as the draft.
    const res = await fetch(`/api/admin/pages/${p.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ intent: next === "published" ? "publish" : "unpublish" }) });
    const d = await res.json().catch(() => ({}));
    if (res.ok && d.pendingApproval) { ui.toast("Sent to the owner for approval", "success"); load(); }
    else if (res.ok) { ui.toast(next === "published" ? "Published — live now" : "Unpublished — hidden from the site", "success"); load(); }
    else ui.toast("Couldn't change status", "error");
  }

  /** Owner: put the page back to how it was before the last approved publish. */
  async function undoPublish(p: Page) {
    if (!(await ui.confirm({ title: "Undo the last publish?", message: "The page goes back to the version that was live before it. The current version stays in its history.", confirmLabel: "Undo publish" }))) return;
    const res = await fetch(`/api/admin/pages/${p.id}/review`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "rollback" }) });
    if (res.ok) { ui.toast("Previous version restored", "success"); load(); }
    else ui.toast((await res.json().catch(() => ({}))).error || "Couldn't undo", "error");
  }

  const trashedCount = pages.filter((p) => p.trashed).length;
  const visiblePages = pages.filter((p) => (showTrash ? p.trashed : !p.trashed));

  return (
    <div>
      {/* Azure-style command bar */}
      <div className="az-cmdbar az-cmdbar-inline" role="toolbar" aria-label="Page commands">
        <button type="button" onClick={create}><Icon name="add" size={16} />New page</button>
        {isOwner && <button type="button" onClick={() => setTemplatesOpen(true)} title="Complete sites to start from: design, menu and pages, added as drafts"><Icon name="board" size={16} />Site templates</button>}
        <button type="button" onClick={generateWithAI}><Icon name="sparkle" size={16} />Generate with AI</button>
        <button type="button" onClick={createHtmlPage}><Icon name="code" size={16} />Blank HTML page</button>
        <span className="az-sep" />
        <button type="button" onClick={importFromUrl}><Icon name="link" size={16} />Import URL</button>
        <button type="button" onClick={importWholeSite} disabled={importing}><Icon name="globe" size={16} />{importing ? "Importing…" : "Import whole site"}</button>
        <label className="az-cmd-label"><Icon name="upload" size={16} />Import HTML<input type="file" accept=".html,.htm" hidden onChange={(e) => importHtml(e.target.files)} /></label>
        {isOwner && <label className="az-cmd-label" title="A website template as a ZIP: HTML pages with their CSS, images and fonts"><Icon name="folder" size={16} />Import template (ZIP)<input type="file" accept=".zip,application/zip" hidden disabled={importing} onChange={importTemplateZip} /></label>}
        {isOwner && <button type="button" onClick={() => setMockupOpen(true)} title="Design images (one per page) become editable draft pages"><Icon name="mockup" size={16} />Build from mockup</button>}
        <label className="az-cmd-label" title="WordPress export (Tools › Export): pages, posts, media and 301 redirects"><Icon name="document" size={16} />From WordPress<input type="file" accept=".xml,text/xml,application/xml" hidden disabled={importing} onChange={importWordPress} /></label>
        <label className="az-cmd-label" title="Output of the template-importer tool (theme + block pages)"><Icon name="upload" size={16} />Import JSON<input type="file" accept=".json" hidden onChange={(e) => importJson(e.target.files)} /></label>
        <span className="az-grow" />
        {trashedCount > 0 && (
          <div className="az-seg" role="group" aria-label="View">
            <button type="button" aria-pressed={!showTrash} onClick={() => setShowTrash(false)} style={{ width: "auto", padding: "0 10px" }}>Pages</button>
            <button type="button" aria-pressed={showTrash} onClick={() => setShowTrash(true)} style={{ width: "auto", padding: "0 10px" }}>Trash ({trashedCount})</button>
          </div>
        )}
      </div>
      {err && <p className="az-msg az-msg-error"><Icon name="error" size={16} />{err}</p>}
      {mockupOpen && <MockupImport locale={locale} onClose={() => setMockupOpen(false)} onDone={() => load()} />}
      {isOwner && <TemplatePendingBar key={templatesKey} locale={locale} onChange={() => load()} />}
      {templatesOpen && <TemplateLibrary locale={locale} onClose={() => { setTemplatesOpen(false); setTemplatesKey((k) => k + 1); }} onInstalled={() => load()} />}
      {newOpen && <NewPageDialog locale={locale} pages={pages} onClose={() => setNewOpen(false)} onCreated={(id) => { setNewOpen(false); router.push(`/${locale}/admin/pages/${id}`); }} />}
      {wpJob && wpJob.stage !== "done" && (
        <div className={`az-msg ${wpJob.stage === "failed" ? "az-msg-warn" : "az-msg-info"}`} role="status" style={{ margin: "10px 12px 0", flexWrap: "wrap" }}>
          <Icon name={wpJob.stage === "failed" ? "warning" : "document"} size={16} />
          <span style={{ flex: "1 1 240px", display: "inline-flex", flexWrap: "wrap", gap: 4 }}>
            {wpJob.stage === "failed" ? <b>WordPress import stopped</b> : <b>WordPress import</b>}
            {wpJob.stage !== "failed" && wpJob.siteUrl && <span data-no-translate>({wpJob.siteUrl})</span>}
            {wpJob.stage === "content" && <span>Importing pages and posts</span>}
            {wpJob.stage === "review" && <span>Waiting for your decision on pages that already exist</span>}
            {wpJob.stage === "media" && <span>Downloading media files</span>}
            {wpJob.stage === "rewrite" && <span>Pointing content at the downloaded files</span>}
            {wpJob.stage !== "failed" && <span data-no-translate>{Math.round(wpJob.progress * 100)}%</span>}
            {wpJob.stage === "failed" && wpJob.error && <span>{wpJob.error}</span>}
          </span>
          {wpJob.stage !== "failed" && <progress value={wpJob.progress} max={1} style={{ width: 120 }} aria-label="Import progress" />}
          {wpJob.stage !== "failed" && !importing && <button type="button" className="btn-secondary" onClick={() => driveWpJob()}>{wpJob.stage === "review" ? <>Review</> : <>Continue</>}</button>}
          {wpJob.stage !== "failed" && <button type="button" className="btn-secondary" onClick={stopWpJob}>Stop</button>}
          {wpJob.stage === "failed" && <button type="button" className="btn-secondary" onClick={() => setWpJob(null)}>Dismiss</button>}
        </div>
      )}

      <div
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); importHtml(e.dataTransfer.files); }}
        className="az-media-main"
        style={dragging ? { outline: "2px dashed var(--ep3-accent)", outlineOffset: 2 } : undefined}
      >
        <div className="az-grid-wrap">
          <table className="az-table">
            <thead><tr><th>Name</th><th>Address</th><th>Type</th><th>Status</th><th>Updated</th><th /></tr></thead>
            <tbody>
              {visiblePages.map((p) => {
                const name = p.title[locale] || p.title.en;
                const scheduled = p.status === "draft" && p.publishAt;
                return (
                  <tr key={p.id}>
                    <td>
                      {p.trashed ? <span className="az-namecell" style={{ color: "var(--ep3-ink-3)" }}><Icon name="page" size={16} /><span>{name}</span></span> : (
                        <Link href={`/${locale}/admin/pages/${p.id}`} className="az-namecell"><Icon name={p.mode === "html" ? "code" : "page"} size={16} /><span data-no-translate>{name}</span></Link>
                      )}
                      {p.system && <span className="az-tag" style={{ marginInlineStart: 8 }}>system</span>}
                    </td>
                    <td><code>/{p.slug || ""}</code></td>
                    <td>{p.mode === "html" ? "HTML" : `${p.blocks.length} blocks`}</td>
                    <td>
                      {p.trashed ? <span className="az-state">In trash</span> : (
                        <button type="button" className="az-link" onClick={() => togglePublish(p)} title={p.status === "published" ? "Click to unpublish" : "Click to publish now"}>
                          <span className={`az-state ${p.status === "published" ? "az-ok" : ""}`}>{p.status === "published" ? "Published" : scheduled ? (p.publishAt! <= new Date().toISOString() ? "Live · scheduled" : `Scheduled ${new Date(p.publishAt!).toLocaleDateString()}`) : "Draft"}</span>
                        </button>
                      )}
                      {!p.trashed && p.review?.state === "requested" && <span className="az-state ml-1">{p.staged ? "Changes awaiting approval" : "Awaiting approval"}</span>}
                      {!p.trashed && p.staged && p.review?.state !== "requested" && <span className="az-state ml-1" title="Saved in the editor, not live yet: open the page and Publish">Unpublished changes</span>}
                      {!p.trashed && p.review?.state === "changes-requested" && <span className="az-state ml-1" title={p.review.note}>Changes requested</span>}
                    </td>
                    <td data-visual-mask>{new Date(p.updatedAt).toLocaleDateString()}</td>
                    <td className="az-rowactions">
                      {p.trashed ? (
                        <>
                          <button type="button" className="btn-secondary" onClick={() => restore(p.id)}>Restore</button>
                          <button type="button" className="az-hbtn-dark" onClick={() => deleteForever(p.id, name)} title="Delete forever" aria-label="Delete forever"><Icon name="trash" size={16} /></button>
                        </>
                      ) : (
                        <>
                          <a className="az-hbtn-dark" href={`/${locale}/${p.slug}`} target="_blank" rel="noopener noreferrer" title="View" aria-label="View"><Icon name="arrow-up-right" size={16} /></a>
                          <button type="button" className="az-hbtn-dark" onClick={() => duplicate(p.id)} title="Duplicate" aria-label="Duplicate"><Icon name="copy" size={16} /></button>
                          {isOwner && p.lastPublishRevision && <button type="button" className="az-hbtn-dark" onClick={() => undoPublish(p)} title="Undo last publish" aria-label="Undo last publish"><Icon name="refresh" size={16} /></button>}
                          <Link className="az-hbtn-dark" href={`/${locale}/admin/pages/${p.id}`} title="Edit" aria-label="Edit"><Icon name="edit" size={16} /></Link>
                          <button type="button" className="az-hbtn-dark" onClick={() => remove(p.id, name)} title="Move to Trash" aria-label="Move to Trash"><Icon name="trash" size={16} /></button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {visiblePages.length === 0 && <p className="az-empty">{showTrash ? "Trash is empty." : "Loading…"}</p>}
        </div>
      </div>
      <p className="az-sub" style={{ marginTop: 8 }}>Tip: drop a .html file on this list to import it as a page; its own styles and scripts are kept.</p>
    </div>
  );
}

// ─── Menu ───────────────────────────────────────────────
export function MenuPanel() {
  const [nav, setNav] = useState<NavItem[]>([]);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    fetch("/api/admin/nav").then(async (r) => r.ok && setNav((await r.json()).nav));
  }, []);

  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= nav.length) return;
    const next = nav.slice();
    [next[i], next[j]] = [next[j], next[i]];
    setNav(next);
  };
  const set = (i: number, patch: Partial<NavItem>) => setNav(nav.map((n, k) => (k === i ? { ...n, ...patch } : n)));

  // Sub-link ops (one level deep).
  const setChild = (i: number, ci: number, patch: Partial<NavItem>) =>
    set(i, { children: (nav[i].children ?? []).map((c, k) => (k === ci ? { ...c, ...patch } : c)) });
  const addChild = (i: number) =>
    set(i, { children: [...(nav[i].children ?? []), { id: uid(), label: { en: "New sub-link", fr: "Nouveau sous-lien" }, href: "" }] });
  const removeChild = (i: number, ci: number) => set(i, { children: (nav[i].children ?? []).filter((_, k) => k !== ci) });
  const moveChild = (i: number, ci: number, dir: -1 | 1) => {
    const kids = (nav[i].children ?? []).slice();
    const j = ci + dir;
    if (j < 0 || j >= kids.length) return;
    [kids[ci], kids[j]] = [kids[j], kids[ci]];
    set(i, { children: kids });
  };

  async function save() {
    await fetch("/api/admin/nav", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nav }) });
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <p className="text-sm text-ink-soft">Manage the top navigation. Link to a page slug (e.g. <code>services</code>) or a full URL.</p>
        <button onClick={save} className="btn-primary py-2 text-sm">{saved ? "Saved ✓" : "Save menu"}</button>
      </div>
      <div className="space-y-3">
        {nav.map((item, i) => (
          <div key={item.id} className="card space-y-3 p-4">
            <div className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto]">
              <label className="block"><span className="mb-1 block text-xs text-ink-soft">Label (EN)</span><input className="field" value={item.label.en} onChange={(e) => set(i, { label: { ...item.label, en: e.target.value } })} /></label>
              <label className="block"><span className="mb-1 block text-xs text-ink-soft">Label (FR)</span><input className="field" value={item.label.fr} onChange={(e) => set(i, { label: { ...item.label, fr: e.target.value } })} /></label>
              <label className="block"><span className="mb-1 block text-xs text-ink-soft">Link (slug or URL)</span><input className="field" value={item.href} onChange={(e) => set(i, { href: e.target.value })} /></label>
              <div className="flex items-end gap-1">
                <button onClick={() => move(i, -1)} className="rounded p-2 hover:bg-sand"><Icon name="arrow-up" size={15} /></button>
                <button onClick={() => move(i, 1)} className="rounded p-2 hover:bg-sand"><Icon name="arrow-down" size={15} /></button>
                <button onClick={() => setNav(nav.filter((_, k) => k !== i))} className="rounded p-2 text-red-600 hover:bg-sand"><Icon name="trash" size={15} /></button>
              </div>
            </div>
            {(item.children ?? []).map((c, ci) => (
              <div key={c.id} className="ml-6 grid gap-3 border-l-2 border-line pl-4 sm:grid-cols-[1fr_1fr_1fr_auto]">
                <label className="block"><span className="mb-1 block text-xs text-ink-soft">Sub-label (EN)</span><input className="field" value={c.label.en} onChange={(e) => setChild(i, ci, { label: { ...c.label, en: e.target.value } })} /></label>
                <label className="block"><span className="mb-1 block text-xs text-ink-soft">Sub-label (FR)</span><input className="field" value={c.label.fr} onChange={(e) => setChild(i, ci, { label: { ...c.label, fr: e.target.value } })} /></label>
                <label className="block"><span className="mb-1 block text-xs text-ink-soft">Link (slug or URL)</span><input className="field" value={c.href} onChange={(e) => setChild(i, ci, { href: e.target.value })} /></label>
                <div className="flex items-end gap-1">
                  <button onClick={() => moveChild(i, ci, -1)} className="rounded p-2 hover:bg-sand"><Icon name="arrow-up" size={15} /></button>
                  <button onClick={() => moveChild(i, ci, 1)} className="rounded p-2 hover:bg-sand"><Icon name="arrow-down" size={15} /></button>
                  <button onClick={() => removeChild(i, ci)} className="rounded p-2 text-red-600 hover:bg-sand"><Icon name="trash" size={15} /></button>
                </div>
              </div>
            ))}
            <button onClick={() => addChild(i)} className="ml-6 text-xs font-semibold text-brand">+ Add sub-link</button>
          </div>
        ))}
        <button onClick={() => setNav([...nav, { id: uid(), label: { en: "New link", fr: "Nouveau lien" }, href: "" }])} className="btn-secondary py-2 text-sm">
          <Icon name="add" size={15} /> Add menu item
        </button>
      </div>
    </div>
  );
}

// ─── Media ──────────────────────────────────────────────
export function MediaPanel() {
  return <MediaLibrary />;
}

// ─── Blog ───────────────────────────────────────────────
export function BlogPanel({ locale }: { locale: Locale }) {
  const router = useRouter();
  const ui = useAdminUI();
  const [posts, setPosts] = useState<Post[]>([]);
  const [err, setErr] = useState("");
  const [showPostTrash, setShowPostTrash] = useState(false);

  useEffect(() => {
    fetch("/api/admin/posts").then(async (r) => r.ok && setPosts((await r.json()).posts));
  }, []);

  async function create() {
    const title = await ui.prompt({ title: "New post", label: "Post title", placeholder: "e.g. How we ship faster", confirmLabel: "Create", validate: (v) => (v.trim() ? null : "Enter a title") });
    if (!title) return;
    const res = await fetch("/api/admin/posts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title, slug: slugify(title) }) });
    const data = await res.json();
    if (res.ok) router.push(`/${locale}/admin/posts/${data.post.id}`);
    else {
      setErr(data.error || "Failed");
      ui.toast(data.error || "Failed to create post", "error");
    }
  }

  async function writeWithAI() {
    const topic = await ui.prompt({ title: "Write an article with AI", message: "Give a topic — AI drafts a full article (title, summary, body, keywords) as a draft post.", label: "Topic", placeholder: "e.g. 5 ways to cut your energy bill this winter", confirmLabel: "Write" });
    if (!topic) return;
    ui.toast("Writing your article…");
    const res = await fetch("/api/admin/ai/article", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ topic, locale }) });
    const data = await res.json();
    if (res.ok) { ui.toast("Draft article created", "success"); router.push(`/${locale}/admin/posts/${data.post.id}`); }
    else ui.toast(data.error || "Couldn't write the article", "error");
  }

  async function bulkFromCsv(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const csv = await file.text();
    ui.toast("Writing articles… (up to 3 per run)");
    const res = await fetch("/api/admin/ai/bulk-articles", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ csv, locale }) });
    const data = await res.json();
    if (res.ok) {
      setPosts((await (await fetch("/api/admin/posts")).json()).posts);
      ui.toast(`Created ${data.created} draft(s)${data.capped ? " — run again for more" : ""}`, "success");
    } else ui.toast(data.error || "Bulk generation failed", "error");
  }

  async function reloadPosts() {
    setPosts((await (await fetch("/api/admin/posts")).json()).posts);
  }

  async function remove(id: string, title: string) {
    if (!(await ui.confirm({ title: "Move to Trash?", message: `“${title}” is hidden from the site but can be restored.`, confirmLabel: "Move to Trash" }))) return;
    await fetch(`/api/admin/posts/${id}`, { method: "DELETE" });
    ui.toast("Moved to Trash", "success");
    reloadPosts();
  }

  async function restorePost(id: string) {
    await fetch(`/api/admin/posts/${id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ trashed: false }) });
    ui.toast("Restored", "success");
    reloadPosts();
  }

  async function deletePostForever(id: string, title: string) {
    if (!(await ui.confirm({ title: "Delete forever?", message: `“${title}” will be permanently removed. This cannot be undone.`, confirmLabel: "Delete forever", danger: true }))) return;
    await fetch(`/api/admin/posts/${id}?force=1`, { method: "DELETE" });
    ui.toast("Deleted forever", "success");
    reloadPosts();
  }

  async function duplicatePost(id: string) {
    const res = await fetch(`/api/admin/posts/${id}/duplicate`, { method: "POST" });
    const d = await res.json().catch(() => ({}));
    if (res.ok) {
      ui.toast("Duplicated as a draft", "success");
      router.push(`/${locale}/admin/posts/${d.post.id}`);
    } else ui.toast(d.error || "Duplicate failed", "error");
  }

  const trashedPosts = posts.filter((p) => p.trashed).length;
  const visiblePosts = posts.filter((p) => (showPostTrash ? p.trashed : !p.trashed));

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink-soft">Publish news and articles at <code>/blog</code>.</p>
        <div className="flex flex-wrap gap-2">
          <label className="btn-secondary cursor-pointer py-2 text-sm" title="Bulk-generate drafts from a CSV/list of topics (one per line)">
            <Icon name="upload" size={16} /> Bulk from CSV
            <input type="file" accept=".csv,.txt,text/csv,text/plain" className="hidden" onChange={bulkFromCsv} />
          </label>
          <button onClick={writeWithAI} className="btn-secondary py-2 text-sm"><Icon name="sparkle" size={16} /> Write with AI</button>
          <button onClick={create} className="btn-primary py-2 text-sm"><Icon name="add" size={16} /> New post</button>
        </div>
      </div>
      {err && <p className="mb-3 text-sm text-red-600">{err}</p>}
      {trashedPosts > 0 && (
        <div className="mb-3 flex gap-2 text-sm">
          <button onClick={() => setShowPostTrash(false)} className={`rounded-full px-3 py-1 font-semibold ${!showPostTrash ? "bg-brand text-white" : "bg-surface-soft text-ink-soft"}`}>Posts</button>
          <button onClick={() => setShowPostTrash(true)} className={`rounded-full px-3 py-1 font-semibold ${showPostTrash ? "bg-brand text-white" : "bg-surface-soft text-ink-soft"}`}>Trash ({trashedPosts})</button>
        </div>
      )}
      <div className="card divide-y divide-line">
        {visiblePosts.map((p) => (
          <div key={p.id} className="flex items-center gap-3 p-4">
            <div className="flex-1">
              <p className="font-semibold text-brand">
                {p.title[locale] || p.title.en}
                {!p.trashed && p.status === "draft" && !p.publishAt && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">DRAFT</span>}
                {!p.trashed && p.status === "draft" && p.publishAt && (
                  <span className="ml-2 rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700" title={new Date(p.publishAt).toLocaleString()}>
                    {p.publishAt <= new Date().toISOString() ? "LIVE · SCHEDULED" : "SCHEDULED"}
                  </span>
                )}
              </p>
              <p className="text-xs text-ink-soft">/blog/{p.slug} · {p.date}</p>
            </div>
            {p.trashed ? (
              <>
                <button onClick={() => restorePost(p.id)} className="btn-secondary py-1.5 text-sm">Restore</button>
                <button onClick={() => deletePostForever(p.id, p.title[locale] || p.title.en)} className="rounded p-2 text-ink-soft hover:text-red-600" title="Delete forever"><Icon name="trash" size={16} /></button>
              </>
            ) : (
              <>
                <button onClick={() => duplicatePost(p.id)} className="rounded p-2 text-ink-soft hover:text-brand" title="Duplicate"><Icon name="grip" size={16} /></button>
                <Link href={`/${locale}/admin/posts/${p.id}`} className="btn-secondary py-1.5 text-sm"><Icon name="edit" size={15} /> Edit</Link>
                <button onClick={() => remove(p.id, p.title[locale] || p.title.en)} className="rounded p-2 text-ink-soft hover:text-red-600" title="Move to Trash"><Icon name="trash" size={16} /></button>
              </>
            )}
          </div>
        ))}
        {visiblePosts.length === 0 && <p className="p-6 text-center text-sm text-ink-soft">{showPostTrash ? "Trash is empty." : "No posts yet."}</p>}
      </div>

      <CommentsQueue />
      <ForumQueue />
    </div>
  );
}

/** Forum moderation — pending topics & replies (feature is opt-in). */
function ForumQueue() {
  const ui = useAdminUI();
  type T = { id: string; title: string; body: string; author: string; createdAt: string; status: string; spam?: boolean };
  type R = { id: string; threadId: string; body: string; author: string; createdAt: string; status: string; spam?: boolean };
  const [threads, setThreads] = useState<T[]>([]);
  const [replies, setReplies] = useState<R[]>([]);

  async function load(signal?: AbortSignal) {
    const res = await fetch("/api/admin/forum", { signal });
    if (signal?.aborted) return;
    if (!res.ok) return;
    const d = await res.json();
    if (signal?.aborted) return;
    setThreads(d.threads ?? []);
    setReplies(d.replies ?? []);
  }
  useAdminLoad(load);

  async function moderate(kind: "thread" | "reply", id: string, status: "approved" | "pending") {
    await fetch("/api/admin/forum", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, id, status }) });
    ui.toast(status === "approved" ? "Approved" : "Unapproved", "success");
    load();
  }
  async function del(kind: "thread" | "reply", id: string) {
    await fetch(`/api/admin/forum?kind=${kind}&id=${id}`, { method: "DELETE" });
    load();
  }

  const pending: ({ kind: "thread" | "reply" } & (T | R))[] = [
    ...threads.filter((t) => t.status === "pending").map((t) => ({ kind: "thread" as const, ...t })),
    ...replies.filter((r) => r.status === "pending").map((r) => ({ kind: "reply" as const, ...r })),
  ];
  if (threads.length === 0 && replies.length === 0) return null;

  return (
    <div className="mt-8">
      <h3 className="mb-3 font-display font-bold text-brand">Forum{pending.length > 0 && <span className="ml-2 rounded-full bg-brand px-2.5 py-0.5 text-xs font-semibold text-white">{pending.length} awaiting review</span>}</h3>
      <div className="card divide-y divide-line">
        {pending.map((p) => (
          <div key={`${p.kind}-${p.id}`} className="flex items-start justify-between gap-3 p-4">
            <div className="min-w-0">
              <p className="text-sm">
                <span className="rounded bg-surface-soft px-1.5 py-0.5 text-[10px] font-bold uppercase text-ink-soft">{p.kind}</span>
                <span className="ml-2 font-semibold text-brand">{p.author}</span>
                <span className="ml-2 text-xs text-ink-soft">{new Date(p.createdAt).toLocaleString()}</span>
                {p.spam && <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-red-700">spam?</span>}
              </p>
              {"title" in p && p.title && <p className="mt-1 text-sm font-semibold">{p.title}</p>}
              <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-sm text-ink">{p.body}</p>
            </div>
            <div className="flex shrink-0 gap-2">
              <button onClick={() => moderate(p.kind, p.id, "approved")} className="btn-secondary py-1.5 text-sm">Approve</button>
              <button onClick={() => del(p.kind, p.id)} className="rounded p-2 text-ink-soft hover:text-red-600" title="Delete"><Icon name="trash" size={15} /></button>
            </div>
          </div>
        ))}
        {pending.length === 0 && <p className="p-6 text-center text-sm text-ink-soft">Nothing waiting for review.</p>}
      </div>
    </div>
  );
}

/** Comment moderation queue — nothing is public until approved here. */
function CommentsQueue() {
  const ui = useAdminUI();
  type C = { id: string; postSlug: string; author: string; body: string; createdAt: string; status: "pending" | "approved"; spam?: boolean };
  const [comments, setComments] = useState<C[]>([]);
  const [filter, setFilter] = useState<"pending" | "approved">("pending");

  async function load(signal?: AbortSignal) {
    const res = await fetch("/api/admin/comments", { signal });
    if (signal?.aborted) return;
    if (!res.ok) return;
    const { comments } = await res.json();
    if (!signal?.aborted) setComments(comments ?? []);
  }
  useAdminLoad(load);

  async function moderate(id: string, status: "approved" | "pending") {
    await fetch(`/api/admin/comments/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) });
    ui.toast(status === "approved" ? "Comment approved" : "Comment unapproved", "success");
    load();
  }
  async function del(id: string) {
    await fetch(`/api/admin/comments/${id}`, { method: "DELETE" });
    load();
  }

  const pending = comments.filter((c) => c.status === "pending").length;
  const visible = comments.filter((c) => c.status === filter);

  return (
    <div className="mt-8">
      <div className="mb-3 flex items-center gap-3">
        <h3 className="font-display font-bold text-brand">Comments</h3>
        <button onClick={() => setFilter("pending")} className={`rounded-full px-3 py-1 text-xs font-semibold ${filter === "pending" ? "bg-brand text-white" : "bg-surface-soft text-ink-soft"}`}>
          Awaiting review{pending > 0 && ` (${pending})`}
        </button>
        <button onClick={() => setFilter("approved")} className={`rounded-full px-3 py-1 text-xs font-semibold ${filter === "approved" ? "bg-brand text-white" : "bg-surface-soft text-ink-soft"}`}>
          Approved
        </button>
      </div>
      <div className="card divide-y divide-line">
        {visible.map((c) => (
          <div key={c.id} className="flex items-start justify-between gap-3 p-4">
            <div className="min-w-0">
              <p className="text-sm">
                <span className="font-semibold text-brand">{c.author}</span>
                <span className="ml-2 text-xs text-ink-soft">on /blog/{c.postSlug} · {new Date(c.createdAt).toLocaleString()}</span>
                {c.spam && <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-red-700">spam?</span>}
              </p>
              <p className="mt-1 whitespace-pre-wrap text-sm text-ink">{c.body}</p>
            </div>
            <div className="flex shrink-0 gap-2">
              {c.status === "pending" ? (
                <button onClick={() => moderate(c.id, "approved")} className="btn-secondary py-1.5 text-sm">Approve</button>
              ) : (
                <button onClick={() => moderate(c.id, "pending")} className="btn-secondary py-1.5 text-sm">Unapprove</button>
              )}
              <button onClick={() => del(c.id)} className="rounded p-2 text-ink-soft hover:text-red-600" title="Delete"><Icon name="trash" size={15} /></button>
            </div>
          </div>
        ))}
        {visible.length === 0 && <p className="p-6 text-center text-sm text-ink-soft">{filter === "pending" ? "No comments waiting for review." : "No approved comments yet."}</p>}
      </div>
    </div>
  );
}

// ─── Site settings ──────────────────────────────────────
export function SitePanel() {
  const [s, setS] = useState<SiteSettings | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    fetch("/api/admin/settings").then(async (r) => r.ok && setS((await r.json()).settings));
  }, []);

  if (!s) return <p className="text-sm text-ink-soft">Loading…</p>;
  const set = (patch: Partial<SiteSettings>) => setS({ ...s, ...patch });
  // Translated fields get one box per active language (3.8: not only English and French).
  const langs = s.locales?.length ? s.locales : ["en", "fr"];
  const loc = (label: string, value: Localized | Record<string, string> | undefined, onChange: (v: Localized) => void) =>
    langs.map((l) => <SiteTextField key={l} label={`${label} (${l.toUpperCase()})`} value={(value as Record<string, string> | undefined)?.[l] ?? ""} onChange={(v) => onChange({ en: "", fr: "", ...(value ?? {}), [l]: v } as Localized)} />);
  const cols = s.footerColumns ?? [];
  const setCol = (i: number, c: NonNullable<SiteSettings["footerColumns"]>[number] | null) => {
    const next = cols.slice();
    if (c) next[i] = c; else next.splice(i, 1);
    set({ footerColumns: next });
  };

  async function save() {
    await fetch("/api/admin/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ settings: s }) });
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  return (
    <div className="grid items-start gap-4 xl:grid-cols-2">
      <div className="card space-y-3 p-5">
        <h3 className="font-display font-bold text-brand">Business details</h3>
        <SiteTextField label="Brand name" value={s.brandName} onChange={(v) => set({ brandName: v })} />
        <SiteTextField label="Phone" value={s.phone} onChange={(v) => set({ phone: v })} />
        <SiteTextField label="Email" value={s.email} onChange={(v) => set({ email: v })} />
        <SiteTextField label="Address" value={s.address} onChange={(v) => set({ address: v })} />
        <SiteTextField label="Hours" value={s.hours} onChange={(v) => set({ hours: v })} />
      </div>
      <div className="card space-y-3 p-5">
        <h3 className="font-display font-bold text-brand">Languages</h3>
        <p className="text-xs text-ink-soft">
          Content locale codes, comma-separated (e.g. <code className="rounded bg-surface-soft px-1">en, fr, es</code>). English (en) is always kept as the fallback. Add a code, then translate pages into it (per-page Translate, or AI → Whole-site translation). Visitors get a language switcher.
        </p>
        <SiteTextField
          label="Active languages"
          value={(s.locales?.length ? s.locales : ["en", "fr"]).join(", ")}
          onChange={(v) => set({ locales: v.split(",").map((x) => x.trim().toLowerCase()).filter(isLocale) })}
        />
      </div>
      <div className="card space-y-3 p-5">
        <h3 className="font-display font-bold text-brand">Logo</h3>
        <p className="text-xs text-ink-soft">A picture logo replaces the brand name in the header and footer. SVG, PNG or WebP with a transparent background works best.</p>
        <MediaField value={s.logo ?? ""} onChange={(v) => set({ logo: v || undefined })} />
        <label className="block text-sm"><span className="mb-1 block font-medium text-ink">Logo height</span>
          <select className="field" value={s.logoHeight ?? "m"} onChange={(e) => set({ logoHeight: e.target.value as "s" | "m" | "l" })}>
            <option value="s">Small</option><option value="m">Medium</option><option value="l">Large</option>
          </select>
        </label>
      </div>
      <div className="card space-y-3 p-5">
        <h3 className="font-display font-bold text-brand">Header</h3>
        <label className="block text-sm"><span className="mb-1 block font-medium text-ink">Layout</span>
          <select className="field" value={s.headerLayout ?? "drawer"} onChange={(e) => set({ headerLayout: e.target.value as SiteSettings["headerLayout"] })}>
            <option value="drawer">Logo and a Menu button (links open below it)</option>
            <option value="inline">Logo with the menu links on the bar</option>
            <option value="centered">Centred logo, menu links below it</option>
          </select>
        </label>
        <label className="block text-sm"><span className="mb-1 block font-medium text-ink">Position</span>
          <select className="field" value={s.headerMode ?? "overlay"} onChange={(e) => set({ headerMode: e.target.value as SiteSettings["headerMode"] })}>
            <option value="overlay">Over the first section (see-through until the page scrolls)</option>
            <option value="solid">Solid bar above the page</option>
          </select>
        </label>
        {loc("Tagline next to the logo", s.headerTagline, (v) => set({ headerTagline: v }))}
        {loc("Button label", s.headerCta?.label, (v) => set({ headerCta: { ...s.headerCta, label: v } }))}
        <SiteTextField label="Button link" value={s.headerCta?.href ?? ""} onChange={(v) => set({ headerCta: { ...s.headerCta, href: v } })} />
        <label className="flex items-center gap-2 text-sm text-ink">
          <input type="checkbox" checked={s.headerCta?.hidden === true} onChange={(e) => set({ headerCta: { ...s.headerCta, hidden: e.target.checked } })} /> Hide the header button
        </label>
        <h4 className="pt-2 text-sm font-semibold text-ink">Top bar</h4>
        <label className="flex items-center gap-2 text-sm text-ink">
          <input type="checkbox" checked={s.topBar?.enabled === true} onChange={(e) => set({ topBar: { ...s.topBar, enabled: e.target.checked } })} /> Show a thin bar above the header
        </label>
        {s.topBar?.enabled && <>
          {loc("Message", s.topBar?.text, (v) => set({ topBar: { ...s.topBar, text: v } }))}
          <label className="flex items-center gap-2 text-sm text-ink"><input type="checkbox" checked={s.topBar?.contact === true} onChange={(e) => set({ topBar: { ...s.topBar, contact: e.target.checked } })} /> Phone and email</label>
          <label className="flex items-center gap-2 text-sm text-ink"><input type="checkbox" checked={s.topBar?.social === true} onChange={(e) => set({ topBar: { ...s.topBar, social: e.target.checked } })} /> Social icons</label>
        </>}
      </div>
      <div className="card space-y-3 p-5">
        <h3 className="font-display font-bold text-brand">Footer</h3>
        <label className="block text-sm"><span className="mb-1 block font-medium text-ink">Style</span>
          <select className="field" value={s.footerStyle ?? "dark"} onChange={(e) => set({ footerStyle: e.target.value as "dark" | "light" })}>
            <option value="dark">Dark</option><option value="light">Light</option>
          </select>
        </label>
        {loc("Tagline", s.footerTagline, (v) => set({ footerTagline: v }))}
        {loc("License note", s.licenseNote, (v) => set({ licenseNote: v }))}
        <h4 className="pt-2 text-sm font-semibold text-ink">Link columns</h4>
        <p className="text-xs text-ink-soft">Without columns, the footer lists the main menu. Links: a page address such as <code>/about</code> or a full https:// address.</p>
        {cols.map((c, i) => (
          <div key={i} className="space-y-2 rounded-lg border border-line p-3">
            <div className="flex items-center justify-between"><span className="text-xs font-semibold text-ink-soft">Column {i + 1}</span>
              <button type="button" onClick={() => setCol(i, null)} className="ed-icon ed-danger" aria-label="Remove column"><Icon name="trash" size={14} /></button></div>
            {loc("Title", c.title, (v) => setCol(i, { ...c, title: v }))}
            {c.links.map((l, j) => (
              <div key={j} className="grid gap-2 rounded bg-sand/40 p-2">
                {loc("Link text", l.label, (v) => setCol(i, { ...c, links: c.links.map((x, k) => (k === j ? { ...x, label: v } : x)) }))}
                <SiteTextField label="Link" value={l.href} onChange={(v) => setCol(i, { ...c, links: c.links.map((x, k) => (k === j ? { ...x, href: v } : x)) })} />
                <button type="button" className="justify-self-start text-xs font-semibold text-red-600" onClick={() => setCol(i, { ...c, links: c.links.filter((_, k) => k !== j) })}>Remove link</button>
              </div>
            ))}
            {c.links.length < 12 && <button type="button" className="btn-secondary py-1.5 text-xs" onClick={() => setCol(i, { ...c, links: [...c.links, { label: { en: "", fr: "" }, href: "" }] })}>Add link</button>}
          </div>
        ))}
        {cols.length < 4 && <button type="button" className="btn-secondary py-2 text-sm" onClick={() => set({ footerColumns: [...cols, { title: { en: "", fr: "" }, links: [] }] })}><Icon name="add" size={15} />Add column</button>}
      </div>
      <div className="card space-y-3 p-5">
        <h3 className="font-display font-bold text-brand">Community</h3>
        <label className="flex items-center gap-2 text-sm text-ink">
          <input type="checkbox" checked={s.commentsEnabled !== false} onChange={(e) => set({ commentsEnabled: e.target.checked })} />
          Allow comments on blog posts (always moderated — nothing shows before you approve it in the Blog tab)
        </label>
        <label className="flex items-center gap-2 text-sm text-ink">
          <input type="checkbox" checked={s.requireApproval === true} onChange={(e) => set({ requireApproval: e.target.checked })} />
          Require my approval before team members&apos; changes go live (their edits to live pages and posts wait in Overview › Approvals)
        </label>
        <label className="flex items-center gap-2 text-sm text-ink">
          <input type="checkbox" checked={s.forumEnabled === true} onChange={(e) => set({ forumEnabled: e.target.checked })} />
          Enable the community forum at <code className="rounded bg-surface-soft px-1">/forum</code> (moderated topics &amp; replies — queue lives in the Blog tab)
        </label>
      </div>
      <div className="card space-y-3 p-5">
        <h3 className="font-display font-bold text-brand">Custom header &amp; footer (advanced)</h3>
        <p className="text-xs text-ink-soft">
          Raw HTML that <b>replaces</b> the built-in header/footer on every page. Leave empty to keep the standard ones (logo, menus, language switcher). Your Custom CSS applies here too.
        </p>
        <div>
          <span className="mb-1 block text-sm font-medium text-ink">Header HTML</span>
          <CodeEditor value={s.customHeaderHtml ?? ""} onChange={(v) => set({ customHeaderHtml: v })} minHeight={140} ariaLabel="Custom header HTML" placeholder={'<nav class="my-nav">…</nav>'} />
        </div>
        <div>
          <span className="mb-1 block text-sm font-medium text-ink">Footer HTML</span>
          <CodeEditor value={s.customFooterHtml ?? ""} onChange={(v) => set({ customFooterHtml: v })} minHeight={140} ariaLabel="Custom footer HTML" placeholder={"<div>© My company</div>"} />
        </div>
      </div>
      <div className="card space-y-3 p-5">
        <h3 className="font-display font-bold text-brand">Social links</h3>
        <SiteTextField label="Facebook" value={s.social.facebook} onChange={(v) => set({ social: { ...s.social, facebook: v } })} />
        <SiteTextField label="Instagram" value={s.social.instagram} onChange={(v) => set({ social: { ...s.social, instagram: v } })} />
        <SiteTextField label="LinkedIn" value={s.social.linkedin} onChange={(v) => set({ social: { ...s.social, linkedin: v } })} />
        <SiteTextField label="YouTube" value={s.social.youtube} onChange={(v) => set({ social: { ...s.social, youtube: v } })} />
        <SiteTextField label="X" value={s.social.x ?? ""} onChange={(v) => set({ social: { ...s.social, x: v } })} />
        <SiteTextField label="TikTok" value={s.social.tiktok ?? ""} onChange={(v) => set({ social: { ...s.social, tiktok: v } })} />
        <SiteTextField label="WhatsApp (number or link)" value={s.social.whatsapp ?? ""} onChange={(v) => set({ social: { ...s.social, whatsapp: v } })} />
        <SiteTextField label="Telegram" value={s.social.telegram ?? ""} onChange={(v) => set({ social: { ...s.social, telegram: v } })} />
        <SiteTextField label="Pinterest" value={s.social.pinterest ?? ""} onChange={(v) => set({ social: { ...s.social, pinterest: v } })} />
      </div>
      <button onClick={save} className="btn-primary justify-self-start xl:col-span-2">{saved ? "Saved ✓" : "Save settings"}</button>
    </div>
  );
}
