import { safeFetch } from "@/lib/safe-fetch";
import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { mapDate, mapStatus, parseWxr, planImport, rewriteMediaUrls, type WxrItem, type WxrPlan } from "@edgepress/core/wxr";
import { autop, convertBlocks, hasBlocks, stripBlockComments, stripShortcodes } from "@edgepress/core/gutenberg";
import { cleanBlocks } from "@edgepress/core/block-clean";
import { createEntriesBatch, getContentType, getEntries, saveContentType, type Field } from "./content-store";
import { readJsonDoc, writeJsonDoc } from "./storage";
import { addMediaMany, getPages, getPosts, mapPages, mapPosts, savePages, savePosts } from "./cms-store";
import type { Page, Post } from "./cms-types";
import { saveRedirects } from "./redirects-store";
import { putMedia } from "./media-r2";
import { looksLikeSvg, mediaExtension, mediaType } from "./media-security";
import { sanitizeSvg } from "./safe-html";
import { defaultLocale } from "@/i18n/config";

/**
 * WordPress import. Two deliberately separate phases:
 *
 *  1. CONTENT — parse the WXR and write pages/posts/redirects. Storage-only, so
 *     it's fast and can't be defeated by a dead image host.
 *  2. MEDIA — re-download attachments into your own storage, in small batches.
 *     Each file is an outbound request, and Workers caps subrequests per
 *     invocation, so this has to be resumable rather than one big loop.
 *
 * Both phases skip what already exists, so re-running is safe and a half-done
 * import can be finished rather than restarted.
 */

const MEDIA_PREFIX = "wp-import";

export interface ImportSummary {
  pages: { created: number; replaced: number; skipped: number };
  posts: { created: number; replaced: number; skipped: number };
  /** Custom post types imported as content types (portfolio, team, events…). */
  custom: { types: number; entries: number };
  /** Pages converted to editable blocks / kept as HTML because of unsupported blocks. */
  converted: { blocks: number; html: number };
  /** Next item offset when the import continues in another request; null when finished. */
  next: number | null;
  redirects: { created: number; skipped: number };
  /** Attachments found, for the media phase that follows. */
  mediaPending: number;
  notImported: { reason: string; count: number }[];
  /**
   * Slugs that already existed. Every WordPress site has an /about, and so does
   * a fresh EdgePress install — without surfacing this, an import would look
   * like it worked while the owner's real pages were silently dropped.
   */
  collisions: { pages: string[]; posts: string[] };
}

export interface ImportOptions {
  /** Overwrite content whose slug already exists (keeps the existing id, so it
   *  updates in place instead of creating a duplicate). Default false. */
  replaceExisting?: boolean;
  /** Keep WordPress's published state. Default false: everything arrives as a draft to review first. */
  publish?: boolean;
  /** Resumable import: start at this item and stop after `limit` items (pages, posts, then custom types). */
  offset?: number;
  limit?: number;
}

/** One line of the migration report (Administration › Import › report). */
export type ReportLine = { type: string; title: string; link: string; reason: string };
export const REPORT_KEY = "wp-import-report.json";

/** Yoast SEO → EdgePress SEO fields. Yoast templates (%%sitename%%) are dropped. */
function yoast(meta: Record<string, string>) {
  const clean = (v?: string) => (v ?? "").replace(/%%[a-z_]+%%/gi, "").replace(/\s+/g, " ").trim();
  return {
    description: clean(meta["_yoast_wpseo_metadesc"]),
    keywords: clean(meta["_yoast_wpseo_focuskw"]),
    noindex: meta["_yoast_wpseo_meta-robots-noindex"] === "1",
    ogImage: clean(meta["_yoast_wpseo_opengraph-image"]),
  };
}

/** ACF fields of an item: a public meta key whose "_key" twin holds an ACF field id. */
export function acfFields(meta: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (k.startsWith("_") || !/^field_[0-9a-f]{6,}$/i.test(meta[`_${k}`] ?? "")) continue;
    out[k] = v;
  }
  return out;
}


/** What the file contains, without writing anything. */
export function inspectWxr(xml: string): WxrPlan & { siteUrl?: string } {
  const parsed = parseWxr(xml);
  return { ...planImport(parsed), siteUrl: parsed.siteUrl };
}

/** WordPress exports are single-language; put the text in every active locale so
 *  nothing renders blank, and let the owner translate from there. */
const localized = (text: string) => {
  const out: Record<string, string> = { en: text, fr: text };
  out[defaultLocale] = text;
  return out as Record<string, string> & { en: string; fr: string };
};

/** Strip HTML down to a plain sentence or two, for a meta description. */
function toDescription(html: string, limit = 160): string {
  const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return text.length <= limit ? text : `${text.slice(0, limit - 1).trimEnd()}…`;
}

/**
 * Phase 1. Writes content and redirects; leaves media alone.
 * `xml` is the raw WXR file contents.
 */
export type QueueItem = { kind: "page" | "post" | "custom"; it: WxrItem };
/** What every batch needs besides its own items (kept with a server-side import job). */
export type ImportContext = {
  replace: boolean;
  publish: boolean;
  /** attachment id → original URL */
  attachments: Record<string, string>;
  /** custom post type → ACF field keys (and which of them hold images) across ALL its items */
  customKeys: Record<string, { keys: string[]; imageKeys: string[] }>;
};

/** One ordered list, so a batch boundary can fall anywhere and the next batch continues exactly there. */
export function buildQueue(plan: WxrPlan): QueueItem[] {
  return [
    ...plan.pages.map((it) => ({ kind: "page" as const, it })),
    ...plan.posts.map((it) => ({ kind: "post" as const, it })),
    ...Object.values(plan.custom).flatMap((items) => items.map((it) => ({ kind: "custom" as const, it }))),
  ];
}
export function buildContext(plan: WxrPlan, options: { replace?: boolean; publish?: boolean }): ImportContext {
  const attachments = Object.fromEntries(plan.attachments.filter((a) => a.postId && a.attachmentUrl).map((a) => [a.postId!, a.attachmentUrl!]));
  const customKeys: ImportContext["customKeys"] = {};
  for (const [wpType, items] of Object.entries(plan.custom)) {
    const keys = [...new Set(items.flatMap((it) => Object.keys(acfFields(it.meta ?? {}))))].slice(0, 36);
    const imageKeys = keys.filter((k) => items.some((it) => attachments[acfFields(it.meta ?? {})[k] ?? ""]));
    customKeys[wpType] = { keys, imageKeys };
  }
  return { replace: options.replace === true, publish: options.publish === true, attachments, customKeys };
}
export function emptySummary(plan: Pick<WxrPlan, "attachments" | "skipped">): ImportSummary {
  return {
    pages: { created: 0, replaced: 0, skipped: 0 },
    posts: { created: 0, replaced: 0, skipped: 0 },
    custom: { types: 0, entries: 0 },
    converted: { blocks: 0, html: 0 },
    next: null,
    redirects: { created: 0, skipped: 0 },
    mediaPending: plan.attachments.length,
    notImported: plan.skipped,
    collisions: { pages: [], posts: [] },
  };
}
/** Adds one batch's counts to a running total. */
export function addSummary(total: ImportSummary, b: ImportSummary): ImportSummary {
  return {
    ...b,
    pages: { created: total.pages.created + b.pages.created, replaced: total.pages.replaced + b.pages.replaced, skipped: total.pages.skipped + b.pages.skipped },
    posts: { created: total.posts.created + b.posts.created, replaced: total.posts.replaced + b.posts.replaced, skipped: total.posts.skipped + b.posts.skipped },
    custom: { types: total.custom.types + b.custom.types, entries: total.custom.entries + b.custom.entries },
    converted: { blocks: total.converted.blocks + b.converted.blocks, html: total.converted.html + b.converted.html },
    redirects: { created: total.redirects.created + b.redirects.created, skipped: total.redirects.skipped + b.redirects.skipped },
    collisions: { pages: [...total.collisions.pages, ...b.collisions.pages].slice(0, 500), posts: [...total.collisions.posts, ...b.collisions.posts].slice(0, 500) },
  };
}

/**
 * Imports one batch of items. Pages and posts are saved in one write each (whatever the batch size), so a
 * batch stays inside D1's per-request query limit.
 */
export async function importItems(batch: QueueItem[], ctx: ImportContext, summary: ImportSummary, report: ReportLine[]): Promise<void> {
  const status = (wp: string) => (ctx.publish ? mapStatus(wp) : "draft");
  const media = (id: string) => ctx.attachments[id] || undefined;
  const note = (it: WxrItem, reason: string) => { if (report.length < 5000) report.push({ type: it.postType, title: it.title, link: it.link, reason }); };

  // Keep the ids: saving matches on id, so reusing one updates in place
  // while a fresh uuid would leave two pages fighting over the same slug.
  const [existingPages, existingPosts] = await Promise.all([getPages(), getPosts()]);
  const pageIdBySlug = new Map(existingPages.filter((p) => !p.trashed).map((p) => [p.slug, p.id]));
  const postIdBySlug = new Map(existingPosts.filter((p) => !p.trashed).map((p) => [p.slug, p.id]));
  const { gateSave } = await import("./publishing");
  /** Replacing a live page or post with a draft would take it offline: stage the import for approval instead. */
  const stage = <T extends Page | Post>(live: T | undefined, next: T): T => {
    if (!live || ctx.publish || live.status !== "published" || live.trashed) return next;
    return gateSave(live, { ...next, status: "published" }, "WordPress import");
  };
  const pagesOut: Page[] = [];
  const postsOut: Post[] = [];
  const customBatch = new Map<string, WxrItem[]>();

  for (const { kind, it } of batch) {
    if (kind === "custom") { const list = customBatch.get(it.postType) ?? []; list.push(it); customBatch.set(it.postType, list); continue; }
    const seo = yoast(it.meta ?? {});
    const acf = acfFields(it.meta ?? {});
    if (Object.keys(acf).length) note(it, `custom fields (ACF) not shown on ${kind}s: ${Object.keys(acf).slice(0, 6).join(", ")}`);
    if (kind === "page") {
      const existingId = pageIdBySlug.get(it.slug);
      if (existingId && !ctx.replace) { summary.pages.skipped++; summary.collisions.pages.push(it.slug); continue; }
      const conv = hasBlocks(it.content) ? convertBlocks(it.content, media) : null;
      const asBlocks = !!conv && conv.unsupported.length === 0 && conv.blocks.length > 0;
      if (conv?.unsupported.length) note(it, `kept as HTML: ${conv.unsupported.slice(0, 5).join(", ")} cannot be converted`);
      if (asBlocks && conv!.simplified.length) note(it, `converted to blocks; simplified: ${conv!.simplified.join(", ")}`);
      if (asBlocks) summary.converted.blocks++; else summary.converted.html++;
      pagesOut.push(stage(existingPages.find((p) => p.id === existingId), {
        id: existingId ?? randomUUID(),
        slug: it.slug,
        status: status(it.status),
        title: localized(it.title || it.slug),
        description: localized(seo.description || toDescription(it.excerpt || stripBlockComments(it.content))),
        // cleanBlocks gives column children their ids and checks every block like an editor save.
        blocks: asBlocks ? cleanBlocks(conv!.blocks.map((b) => ({ id: randomUUID().slice(0, 12), type: b.type, data: localizeBlock(b.data) }))) : [],
        // Pages that cannot be converted faithfully keep their WordPress markup: the page still looks right.
        mode: asBlocks ? "blocks" : "html",
        rawHtml: asBlocks ? undefined : stripShortcodes(hasBlocks(it.content) ? stripBlockComments(it.content) : autop(it.content)).html,
        seo: { ogImage: seo.ogImage || media(it.thumbnailId ?? "") || undefined, keywords: seo.keywords || undefined, noindex: seo.noindex || undefined },
        updatedAt: new Date().toISOString(),
      } as Page));
      if (existingId) summary.pages.replaced++; else summary.pages.created++;
      pageIdBySlug.set(it.slug, existingId ?? pagesOut.at(-1)!.id);
      continue;
    }
    const existingPostId = postIdBySlug.get(it.slug);
    if (existingPostId && !ctx.replace) { summary.posts.skipped++; summary.collisions.posts.push(it.slug); continue; }
    const conv = hasBlocks(it.content) ? convertBlocks(it.content, media) : null;
    if (conv?.unsupported.length) note(it, `shown as HTML: ${conv.unsupported.slice(0, 5).join(", ")} cannot render here`);
    // 3.8: shortcodes cannot run here; their tags are removed (enclosed text stays) and listed in the report.
    const stripped = stripShortcodes(hasBlocks(it.content) ? stripBlockComments(it.content) : autop(it.content));
    if (stripped.removed.length) note(it, `shortcodes removed: ${stripped.removed.slice(0, 6).map((x) => `[${x}]`).join(", ")}`);
    const body = stripped.html;
    postsOut.push(stage(existingPosts.find((p) => p.id === existingPostId), {
      id: existingPostId ?? randomUUID(),
      slug: it.slug,
      status: status(it.status),
      title: localized(it.title || it.slug),
      excerpt: localized(seo.description || toDescription(it.excerpt || body, 200)),
      cover: media(it.thumbnailId ?? "") ?? "",
      body: localized(body),
      date: mapDate(it.date),
      author: it.author ?? "",
      categories: it.categories,
      tags: it.tags,
    } as Post));
    if (existingPostId) summary.posts.replaced++; else summary.posts.created++;
    postIdBySlug.set(it.slug, existingPostId ?? postsOut.at(-1)!.id);
  }
  await savePages(pagesOut);
  await savePosts(postsOut);

  // Custom post types → content types with their ACF fields, entries as drafts unless publishing.
  for (const [wpType, items] of customBatch) {
    const slug = customTypeSlug(wpType);
    const { keys, imageKeys: imageList } = ctx.customKeys[wpType] ?? { keys: [], imageKeys: [] };
    const imageKeys = new Set(imageList);
    let type = await getContentType(slug);
    if (!type) {
      const fields: Field[] = [
        { key: "title", label: "Title", type: "text", required: true },
        { key: "content", label: "Content", type: "richtext" },
        { key: "image", label: "Featured image", type: "image" },
        ...keys.map((k) => ({ key: k.replace(/[^a-z0-9_]/gi, "_").toLowerCase(), label: k.replace(/[_-]+/g, " "), type: (imageKeys.has(k) ? "image" : "text") as Field["type"] })),
      ];
      const created = await saveContentType({ name: wpType.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()), slug, fields });
      if ("error" in created) { for (const it of items) note(it, `custom type "${wpType}" could not be created: ${created.error}`); continue; }
      type = created;
      summary.custom.types++;
    }
    const existing = new Set((await getEntries(slug)).map((e) => e.slug));
    const inputs = items.filter((it) => ctx.replace || !existing.has(it.slug)).map((it) => {
      const acf = acfFields(it.meta ?? {});
      const data: Record<string, unknown> = { title: it.title, content: hasBlocks(it.content) ? stripBlockComments(it.content) : autop(it.content), image: media(it.thumbnailId ?? "") ?? "" };
      for (const k of keys) {
        const v = acf[k] ?? "";
        const list = /^a:\d+:\{/.test(v);
        data[k.replace(/[^a-z0-9_]/gi, "_").toLowerCase()] = imageKeys.has(k) ? media(v) ?? "" : list ? "" : v;
        if (list) note(it, `ACF field "${k}" holds a list (repeater/gallery) and was left empty`);
      }
      return { slug: it.slug, status: status(it.status), data };
    });
    summary.custom.entries += await createEntriesBatch(slug, inputs);
  }
}

/** The EdgePress content type a WordPress custom post type is imported into. */
export function customTypeSlug(wpType: string): string {
  return wpType.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "imported";
}

/** 301s for every old address, created with the last batch. They take effect once their target is published. */
export async function importRedirects(redirects: WxrPlan["redirects"]): Promise<{ created: number; skipped: number }> {
  return saveRedirects(redirects.map((r) => ({ from: r.from, to: r.to, code: 301, requireLive: true })));
}

/** Imports one slice (`offset`, `limit`) of an export in this request. The admin uses the server-side job
 *  (wp-job.ts) instead; this stays for scripts and tests. */
export async function importWxrContent(xml: string, options: ImportOptions = {}): Promise<ImportSummary> {
  const plan = inspectWxr(xml);
  const offset = Math.max(0, Math.floor(options.offset ?? 0));
  const limit = Math.max(1, Math.min(500, Math.floor(options.limit ?? 500)));
  const queue = buildQueue(plan);
  const summary = emptySummary(plan);
  const report: ReportLine[] = offset === 0 ? [...plan.skippedItems] : await readJsonDoc<ReportLine[]>(REPORT_KEY, []);
  await importItems(queue.slice(offset, offset + limit), buildContext(plan, { replace: options.replaceExisting, publish: options.publish }), summary, report);
  summary.next = offset + limit < queue.length ? offset + limit : null;
  if (summary.next === null) summary.redirects = await importRedirects(plan.redirects);
  await writeJsonDoc(REPORT_KEY, report.slice(0, 5000));
  return summary;
}

/** Localizes block text fields the way the editor stores them (strings → every locale). */
function localizeBlock(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...data };
  if (typeof out.html === "string") out.html = localized(out.html);
  if (Array.isArray(out.columns)) out.columns = (out.columns as { blocks: { type: string; data: Record<string, unknown> }[] }[]).map((c) => ({ blocks: c.blocks.map((b) => ({ type: b.type, data: localizeBlock(b.data) })) }));
  return out;
}

export interface MediaBatchResult {
  imported: number;
  failed: { url: string; reason: string }[];
  /** How many attachments still have no local copy. */
  remaining: number;
  /** Old URL → new URL, for rewriting content. */
  urlMap: Record<string, string>;
}

/**
 * Phase 2. Re-downloads up to `limit` attachments into local storage.
 * Call repeatedly until `remaining` is 0 — that's what keeps a large library
 * inside the per-invocation subrequest budget on Workers.
 */
export async function importWxrMediaBatch(xml: string, limit = 5, alreadyDone: string[] = []): Promise<MediaBatchResult> {
  const { attachments } = inspectWxr(xml);
  return importMediaList(attachments.map((a) => ({ url: a.attachmentUrl ?? "", title: a.title })), limit, alreadyDone);
}

/** Downloads up to `limit` attachments not yet done into your own storage (one outside request each). */
/** The hosts an export's media files are downloaded from (shown to the owner, who approves them by importing). */
export function mediaHosts(list: { url: string }[]): string[] {
  const hosts = new Set<string>();
  for (const { url } of list) { try { const u = new URL(url); if (u.protocol === "https:") hosts.add(u.hostname.toLowerCase()); } catch { /* not a URL */ } }
  return [...hosts].sort().slice(0, 20);
}

export async function importMediaList(list: { url: string; title?: string }[], limit = 5, alreadyDone: string[] = [], approvedHosts: string[] = []): Promise<MediaBatchResult> {
  const done = new Set(alreadyDone);
  const todo = list.filter((a) => a.url && !done.has(a.url));
  const result: MediaBatchResult = { imported: 0, failed: [], remaining: 0, urlMap: {} };
  const items: Parameters<typeof addMediaMany>[0] = [];

  for (const att of todo.slice(0, limit)) {
    const url = att.url;
    try {
      const res = await safeFetch(url, { signal: AbortSignal.timeout(15_000) }, approvedHosts);
      if (!res.ok) { result.failed.push({ url, reason: `HTTP ${res.status}` }); continue; }
      let bytes = new Uint8Array(await res.arrayBuffer());
      // 3.8: SVG attachments are kept only after cleaning (same rules as an upload to Media).
      if (bytes.byteLength <= 2 * 1024 * 1024 && looksLikeSvg(bytes)) {
        const clean = sanitizeSvg(new TextDecoder().decode(bytes));
        if (!clean) { result.failed.push({ url, reason: "SVG without a drawing that can be kept" }); continue; }
        bytes = new TextEncoder().encode(clean);
      }
      const type = mediaType(bytes);
      if (!type || (!type.startsWith("image/") && type !== "application/pdf")) {
        result.failed.push({ url, reason: "Unsupported media content" });
        continue;
      }
      // Different source URLs can share a name. Keep the key stable and unique.
      const hash = createHash("sha256").update(url).digest("hex");
      const key = `${MEDIA_PREFIX}/${hash}.${mediaExtension(type)}`;
      await putMedia(key, bytes, type);
      items.push({
        id: randomUUID(),
        key,
        url: `/api/media/${key}`,
        filename: key.split("/").pop() ?? key,
        size: bytes.byteLength,
        kind: type.startsWith("image/") ? "image" : undefined,
        alt: att.title || "",
        uploadedAt: new Date().toISOString(),
      } as never);
      result.urlMap[url] = `/api/media/${key}`;
      result.imported++;
    } catch (e) {
      result.failed.push({ url, reason: e instanceof Error ? e.message : "download failed" });
    }
  }
  await addMediaMany(items);
  result.remaining = Math.max(0, todo.length - Math.min(limit, todo.length));
  return result;
}

/**
 * Point imported content at the local copies. Run after a media batch, using
 * the map it returned — imported HTML still references the old domain until
 * this happens, which would leave the new site hotlinking the old one.
 */
export async function rewriteImportedMedia(urlMap: Record<string, string>, onlyTypes?: string[]): Promise<{ pages: number; posts: number }> {
  if (Object.keys(urlMap).length === 0) return { pages: 0, posts: 0 };
  const jsonMap = Object.fromEntries(Object.entries(urlMap).map(([a, b]) => [JSON.stringify(a).slice(1, -1), JSON.stringify(b).slice(1, -1)]));
  const swap = <T,>(value: T): T => JSON.parse(rewriteMediaUrls(JSON.stringify(value), jsonMap)) as T;
  // One write for all pages and one for all posts, however many there are.
  const pages = await mapPages((page) => {
    // HTML pages, converted blocks (image/gallery URLs) and the SEO image all point at the old site until now.
    const next = { ...page, rawHtml: page.rawHtml ? rewriteMediaUrls(page.rawHtml, urlMap) : page.rawHtml, blocks: swap(page.blocks), seo: page.seo ? swap(page.seo) : page.seo, staged: page.staged ? swap(page.staged) : page.staged };
    return JSON.stringify(next) === JSON.stringify(page) ? null : next;
  });
  const posts = await mapPosts((post) => {
    const next = { ...post, body: swap(post.body), cover: post.cover ? rewriteMediaUrls(post.cover, urlMap) : post.cover, staged: post.staged ? swap(post.staged) : post.staged };
    return JSON.stringify(next) === JSON.stringify(post) ? null : next;
  });
  // Content entries: the changed ones are written in one batch per type.
  const { getContentTypes, getEntries: list, replaceEntries } = await import("./content-store");
  // Only the content types this import created or filled (an import never needs to read every entry of the site).
  for (const type of (await getContentTypes()).filter((t) => !onlyTypes || onlyTypes.includes(t.slug))) {
    const changed = (await list(type.slug)).map((e) => ({ e, data: swap(e.data) })).filter(({ e, data }) => JSON.stringify(data) !== JSON.stringify(e.data));
    if (changed.length) await replaceEntries(type.slug, changed.map(({ e, data }) => ({ ...e, data, updatedAt: new Date().toISOString() })));
  }
  return { pages, posts };
}
