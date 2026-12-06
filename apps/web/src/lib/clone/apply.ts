/**
 * Applies a clone plan from the admin's browser (3.8). Every step is a small request, so the free Workers plan's
 * per-request limits are never reached: files are uploaded one by one, forms and pages one at a time, then the
 * design draft and the redirects. Nothing goes live: pages are drafts (the home page a working copy), the design
 * is a draft in Appearance. Progress is written to the job's log.
 */
import { mockupBlocks } from "@edgepress/core/mockup";
import { mapStrings, rewriteUrls } from "./html";
import type { ClonePlan, PagePlan } from "./plan";
import type { ClonePackage } from "./types";
import { verifyPage } from "./verify";
import type { DraftBlock } from "./map";

export type Progress = (step: string, done: number, total: number) => void;
type LogEntry = { level: "info" | "warn" | "error"; message: string; data?: unknown };

const post = async <T>(url: string, body: unknown): Promise<T> => {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(d.error || `HTTP ${res.status}`), { status: res.status, data: d });
  return d as T;
};

export class JobLog {
  private queue: LogEntry[] = [];
  constructor(private jobId: string) {}
  add(level: LogEntry["level"], message: string, data?: unknown) { this.queue.push({ level, message, data }); if (this.queue.length >= 20) void this.flush(); }
  async flush() {
    const entries = this.queue.splice(0, 50);
    if (entries.length) await post("/api/admin/studio/jobs", { action: "log", id: this.jobId, entries }).catch(() => {});
  }
}

const EXT_TYPE: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", avif: "image/avif", svg: "image/svg+xml", woff2: "font/woff2", woff: "font/woff", ttf: "font/ttf", otf: "font/otf", mp4: "video/mp4", webm: "video/webm", ico: "image/x-icon" };

/** Uploads the plan's files: from the package when it has them, otherwise downloaded by the server (approved hosts). */
export async function uploadAssets(plan: ClonePlan, pkg: ClonePackage, jobId: string, log: JobLog, progress: Progress, logoSvg?: string): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const folder = `Clone: ${new URL(plan.source).hostname.replace(/^www\./, "")}`.slice(0, 60);
  const list = plan.assets.filter((u) => !/\.ico(\?|$)/i.test(u));
  let done = 0;
  const one = async (url: string) => {
    try {
      const bytes = pkg.assets.get(url);
      if (bytes) {
        const name = decodeURIComponent(new URL(url).pathname.split("/").pop() || "file").slice(0, 100) || "file";
        const ext = (/\.([a-z0-9]{2,5})$/i.exec(name)?.[1] ?? "").toLowerCase();
        const fd = new FormData();
        fd.append("file", new File([bytes as BlobPart], name, { type: EXT_TYPE[ext] ?? "application/octet-stream" }));
        fd.append("folder", folder);
        const res = await fetch("/api/admin/media", { method: "POST", body: fd });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
        map.set(url, d.item.url);
      } else {
        const d = await post<{ url: string }>("/api/admin/studio/clone/asset", { jobId, url, folder });
        map.set(url, d.url);
      }
    } catch (e) {
      log.add("warn", `File not copied (the page keeps the original address): ${url}`, { reason: (e as Error).message });
    }
    progress("Files", ++done, list.length);
  };
  for (let i = 0; i < list.length; i += 4) await Promise.all(list.slice(i, i + 4).map(one));
  // A logo drawn in the page (inline SVG) becomes a file too.
  if (logoSvg) {
    const fd = new FormData();
    fd.append("file", new File([logoSvg], "logo.svg", { type: "image/svg+xml" }));
    fd.append("folder", folder);
    const res = await fetch("/api/admin/media", { method: "POST", body: fd });
    const d = await res.json().catch(() => ({}));
    if (res.ok) map.set("inline-logo.svg", d.item.url); else log.add("warn", "The logo (SVG) could not be saved", { reason: d.error });
  }
  log.add("info", `${map.size} file(s) saved to Media (folder "${folder}")`);
  return map;
}

/** A screenshot region as JPEG base64, for the AI (browser only). */
export async function cropShot(shot: Uint8Array, box: { y: number; h: number }, width = 1440): Promise<string> {
  const bitmap = await createImageBitmap(new Blob([shot as BlobPart], { type: "image/jpeg" }));
  const scale = bitmap.width / width;
  const h = Math.min(Math.max(1, Math.round(box.h * scale)), bitmap.height - Math.round(box.y * scale), 2400);
  const canvas = document.createElement("canvas");
  const outW = Math.min(1280, bitmap.width);
  canvas.width = outW;
  canvas.height = Math.max(1, Math.round(h * (outW / bitmap.width)));
  canvas.getContext("2d")!.drawImage(bitmap, 0, Math.round(box.y * scale), bitmap.width, h, 0, 0, canvas.width, canvas.height);
  const blob: Blob = await new Promise((r) => canvas.toBlob((b) => r(b!), "image/jpeg", 0.72));
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * The AI pass (optional): each exact section the rules could not match is shown to the AI with its exact text.
 * An answer is used only when it keeps at least 85% of the section's text; otherwise the exact section stays.
 */
export async function aiPass(plan: ClonePlan, pkg: ClonePackage, jobId: string, log: JobLog, progress: Progress, limit = 30): Promise<number> {
  const todo: { page: PagePlan; section: number }[] = [];
  for (const page of plan.pages) for (const s of page.sections) if (s.exact && s.kind === "layout") todo.push({ page, section: s.index });
  let used = 0, n = 0;
  for (const t of todo.slice(0, limit)) {
    progress("AI", ++n, Math.min(todo.length, limit));
    const src = pkg.pages.find((p) => p.n === t.page.n);
    const sec = src?.capture.sections[t.section];
    if (!src?.shots.desktop || !sec) continue;
    const blockIndex = t.page.blocks.findIndex((b) => b.type === "section" && b.data.html === sec.html);
    if (blockIndex < 0) continue;
    try {
      const image = await cropShot(src.shots.desktop, sec.box);
      const texts = [...sec.headings.map((h) => h.text), ...sec.texts].slice(0, 120);
      const { answer } = await post<{ answer: unknown }>("/api/admin/studio/clone/ai", { jobId, image, texts, locale: plan.locale });
      const { blocks } = mockupBlocks(answer, plan.locale);
      if (!blocks.length) throw new Error("no usable blocks");
      // Picture slots take the section's own pictures, in order.
      const pics = [...sec.images.map((i) => i.src), ...sec.bgImages];
      let k = 0;
      const filled = blocks.map((b) => mapStrings(b, (s) => s) as DraftBlock).map((b) => fillImages(b, () => pics[k++] ?? ""));
      const v = verifyPage({ ...src.capture, sections: [sec] }, { ...t.page, blocks: filled });
      if (v.textCoverage < 0.85) { log.add("warn", `AI answer for a section of ${t.page.path} left out text: kept exact`, { coverage: v.textCoverage, missing: v.missingText.slice(0, 5) }); continue; }
      t.page.blocks.splice(blockIndex, 1, ...filled);
      const meta = t.page.sections.find((s) => s.index === t.section);
      if (meta) { meta.exact = false; meta.kind = `ai:${filled.map((b) => b.type).join("+")}`; meta.notes.push("Rebuilt by the AI from its screenshot and exact text."); }
      used++;
    } catch (e) {
      log.add("warn", `AI could not rebuild a section of ${t.page.path}: kept exact`, { reason: (e as Error).message });
    }
  }
  if (todo.length > limit) log.add("info", `${todo.length - limit} more section(s) kept exact (AI limit of ${limit} per run)`);
  return used;
}
function fillImages(b: DraftBlock, next: () => string): DraftBlock {
  const walk = (v: unknown, key = ""): unknown => {
    if (Array.isArray(v)) return v.map((x) => walk(x));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    if (v === "" && (key === "image" || key === "bgImage")) return next();
    return v;
  };
  return walk(b) as DraftBlock;
}

/** Writes everything: forms, pages, design draft, redirects. Returns what was created. */
export async function applyPlan(plan: ClonePlan, files: Map<string, string>, jobId: string, log: JobLog, progress: Progress): Promise<{ pages: { n: number; id: string; slug: string; title: string; home: boolean; staged: boolean }[]; forms: string[]; redirects: number; errors: number }> {
  const fix = <T>(v: T): T => mapStrings(v, (s) => (files.has(s) ? files.get(s)! : s.includes("http") ? rewriteUrls(s, files) : s));
  let errors = 0;
  // Forms first: the pages' form blocks point at them.
  const formSlugs = new Map<string, string>();
  const allForms = plan.pages.flatMap((p) => p.forms.map((f) => ({ page: p, form: f })));
  let fi = 0;
  for (const { page, form } of allForms) {
    progress("Forms", ++fi, allForms.length);
    try {
      const slug = `${(page.slug || "home").replace(/\//g, "-")}-form-${fi}-${Date.now().toString(36).slice(-4)}`.slice(0, 60);
      const d = await post<{ form: { slug: string } }>("/api/admin/forms", { name: `${form.title} (${page.title.slice(0, 40)})`.slice(0, 80), slug, fields: form.fields, submitLabel: form.submitLabel });
      formSlugs.set(form.key, d.form.slug);
      log.add("info", `Form created: ${d.form.slug}`);
    } catch (e) { errors++; log.add("error", `Form "${form.title}" could not be created`, { reason: (e as Error).message }); }
  }
  const pages: { n: number; id: string; slug: string; title: string; home: boolean; staged: boolean }[] = [];
  let pi = 0;
  for (const p of plan.pages) {
    progress("Pages", ++pi, plan.pages.length);
    const blocks = fix(p.blocks).map((b) => (b.type === "form" ? { ...b, data: { ...b.data, form: formSlugs.get(String(b.data.form).replace(/^__EP_FORM_|__$/g, "")) ?? "" } } : b));
    try {
      const d = await post<{ id: string; slug: string; staged: boolean }>("/api/admin/studio/clone/page", { jobId, locale: plan.locale, page: { n: p.n, slug: p.slug, home: p.home, replace: p.replaces && !p.home, title: p.title, description: p.description, blocks, ogImage: files.get(p.ogImage) ?? "", noindex: p.noindex } });
      pages.push({ n: p.n, id: d.id, slug: d.slug, title: p.title, home: p.home, staged: d.staged });
      log.add("info", `${d.staged ? `Working copy of the live page /${d.slug}` : p.home ? "Home page" : `Draft page /${d.slug}`} from ${p.path}`, { sections: p.sections.map((s) => s.kind) });
    } catch (e) { errors++; log.add("error", `Page ${p.path} could not be saved`, { reason: (e as Error).message }); }
  }
  progress("Design", 0, 1);
  try {
    const fonts = Object.fromEntries(plan.fonts.filter((f) => files.has(f.url)).map((f) => [f.slot, { family: f.family.replace(/[^A-Za-z0-9 _-]/g, "").slice(0, 40) || "Site font", url: files.get(f.url)! }]));
    const chrome = fix(plan.chrome);
    if (files.has("inline-logo.svg")) chrome.logo = files.get("inline-logo.svg");
    if (chrome.logo && !chrome.logo.startsWith("/api/media/") && !chrome.logo.startsWith("https://")) delete chrome.logo;
    await post("/api/admin/studio/clone/design", { jobId, theme: { ...plan.theme, customFonts: fonts }, nav: plan.nav, brandName: plan.brandName, footerTagline: plan.footerTagline, chrome });
    log.add("info", "Design drafted: colours, fonts, corners, menu, header and footer (Appearance › review and publish)");
  } catch (e) { errors++; log.add("error", "The design could not be drafted", { reason: (e as Error).message }); }
  progress("Design", 1, 1);
  let redirects = 0;
  if (plan.redirects.length) {
    // Each redirect leads to the slug the page actually got.
    const bySource = new Map(plan.pages.map((p) => [p.slug, pages.find((x) => x.n === p.n)?.slug]));
    const list = plan.redirects.map((r) => { const old = r.to.replace(`/${plan.locale}`, "").replace(/^\//, ""); const actual = bySource.get(old); return actual === undefined ? r : { from: r.from, to: `/${plan.locale}${actual ? `/${actual}` : ""}` }; });
    try { redirects = (await post<{ created: number }>("/api/admin/studio/clone/redirects", { jobId, redirects: list })).created; log.add("info", `${redirects} redirect(s) from the old addresses`); }
    catch (e) { errors++; log.add("error", "Redirects could not be saved", { reason: (e as Error).message }); }
  }
  await log.flush();
  return { pages, forms: [...formSlugs.values()], redirects, errors };
}
