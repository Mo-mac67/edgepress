import "server-only";
import { randomUUID } from "node:crypto";
import { atomicUpdate, readJsonDoc, writeJsonDoc } from "./storage";
import { DEFAULT_SEO, DEFAULT_THEME, stagesEdits, type Localized, type MediaItem, type NavItem, type Page, type Post, type SeoSettings, type SiteSettings, type ThemeSettings } from "./cms-types";
import { seedPages, seedNav, seedSettings } from "@/lib/cms-seed";
import { defaultLocale } from "@/i18n/config";

const PAGES = "cms-pages.json";
const NAV = "cms-nav.json";
const SETTINGS = "cms-settings.json";
const POSTS = "cms-posts.json";
const MEDIA = "cms-media.json";
const THEME = "cms-theme.json";

const uid = () => randomUUID().slice(0, 8);

/**
 * When a KV doc is empty/missing, seed it and *best-effort* persist. A failed
 * persist (KV write not permitted in the current runtime context, rate limit,
 * etc.) must NEVER propagate: we still return the freshly-seeded data so pages
 * always render. This is the guard against the empty-KV → write-fail →
 * permanent-500 failure mode that took the site down on 2026-07-10.
 */
async function seedIfEmpty<T>(key: string, current: T[], seed: () => T[]): Promise<T[]> {
  if (current.length > 0) return current;
  const seeded = seed();
  try {
    await writeJsonDoc(key, seeded);
  } catch {
    /* best effort — return seeded data regardless so the page still renders */
  }
  return seeded;
}

// ─── Pages ──────────────────────────────────────────────
export async function getPages(): Promise<Page[]> {
  const stored = await readJsonDoc<Page[] | null>(PAGES, null);
  if (stored !== null) return stored;
  const seed = seedPages();
  try {
    return await atomicUpdate<Page[] | null, Page[]>(PAGES, null, current => {
      const next = current ?? seed;
      return { next, result: next };
    });
  } catch {
    return seed;
  }
}

export async function getPage(slug: string): Promise<Page | null> {
  return (await getPages()).find((p) => p.slug === slug && !p.trashed) ?? null;
}

/**
 * A slug nobody else is using. Two items sharing one slug means the second is
 * permanently unreachable — `getPage`/`getPost` return the first match — which
 * looks like the save worked while the content is invisible. Suffixing the way
 * WordPress does (`about-2`) keeps every item reachable and is what people
 * expect, and unlike throwing it can't break the fifteen callers that treat
 * saving as infallible.
 *
 * Trashed items don't reserve their slug: they aren't served, and restoring one
 * runs back through here and gets re-uniqued.
 */
function uniqueSlug(slug: string, id: string, existing: { id: string; slug: string; trashed?: boolean }[]): string {
  const taken = new Set(existing.filter((p) => p.id !== id && !p.trashed).map((p) => p.slug));
  if (!taken.has(slug)) return slug;
  // "" is the home page. A second one can't also be "", so give it a name.
  const base = slug === "" ? "home" : slug;
  for (let n = 2; n < 1000; n++) {
    const candidate = `${base}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${base}-${Date.now()}`;
}

/** Whether this slug is already used by a different page — for warning in the
 *  editor before a save silently renames it. */
export async function pageSlugTaken(slug: string, exceptId?: string): Promise<boolean> {
  return (await getPages()).some((p) => p.slug === slug && p.id !== exceptId && !p.trashed);
}

/** Every stored change of a page raises its `rev`, the token the editor uses to notice that someone else
 *  changed the page since it was opened (3.7). */
function changePages<R>(mutate: (pages: Page[]) => { next: Page[]; result: R } | { result: R }): Promise<R> {
  return atomicUpdate<Page[] | null, R>(PAGES, null, stored => {
    const before = stored ?? seedPages();
    const r = mutate(before);
    if (!("next" in r)) return r;
    const old = new Map(before.map(p => [p.id, p]));
    const next = r.next.map(p => {
      const o = old.get(p.id);
      return o === p || (o && (p.rev ?? 0) > (o.rev ?? 0)) ? p : { ...p, rev: (o?.rev ?? 0) + 1 };
    });
    return { next, result: r.result };
  });
}

export type CheckedSave = { page: Page } | { conflict: Page } | { missing: true };
/**
 * Saves a page only if nobody changed it since revision `base` (the editor's token); `updatedAt` is kept as
 * given, so saving a working copy does not make a live page look modified (sitemaps, structured data).
 */
export function savePageChecked(id: string, base: number | undefined, change: (current: Page) => Page): Promise<CheckedSave> {
  return changePages<CheckedSave>(pages => {
    const current = pages.find(p => p.id === id);
    if (!current) return { result: { missing: true } };
    if (base !== undefined && (current.rev ?? 0) !== base) return { result: { conflict: current } };
    const changed = change(current);
    const stored: Page = { ...changed, id, slug: uniqueSlug(changed.slug, id, pages), rev: (current.rev ?? 0) + 1 };
    return { next: pages.map(p => (p.id === id ? stored : p)), result: { page: stored } };
  });
}

/** Returns the slug actually stored, which may differ from the one passed in
 *  when it was already taken. */
export async function savePage(page: Page): Promise<string> {
  const updatedAt = new Date().toISOString();
  const slug = await changePages(pages => {
    const slug = uniqueSlug(page.slug, page.id, pages);
    const updated = { ...page, slug, updatedAt };
    const index = pages.findIndex(item => item.id === page.id);
    const next = index < 0 ? [...pages, updated] : pages.map(item => item.id === page.id ? updated : item);
    return { next, result: slug };
  });
  page.slug = slug;
  page.updatedAt = updatedAt;
  return slug;
}

/** Saves many pages in one atomic update (imports): one read and one write, whatever the count. */
export async function savePages(list: Page[]): Promise<string[]> {
  if (!list.length) return [];
  const updatedAt = new Date().toISOString();
  return changePages(pages => {
    let next = pages;
    const slugs: string[] = [];
    for (const page of list) {
      const slug = uniqueSlug(page.slug, page.id, next);
      const updated = { ...page, slug, updatedAt };
      next = next.some(item => item.id === page.id) ? next.map(item => item.id === page.id ? updated : item) : [...next, updated];
      slugs.push(slug);
    }
    return { next, result: slugs };
  });
}
/**
 * Adds imported HTML pages as drafts in one atomic update. Their links to each other are written as
 * `__EP_PAGE_<n>__` (n = position in `items`) and resolved here, after every page has its final slug.
 */
export async function importHtmlPages(items: { title: string; slug: string; html: string; home?: boolean; description?: string; forms?: boolean }[], link: (slug: string) => string, locale = "en"): Promise<Page[]> {
  if (!items.length) return [];
  const loc = (v: string) => ({ en: v, fr: v, [locale]: v }) as Localized;
  return changePages(pages => {
    const created: Page[] = [];
    let next = pages;
    for (const item of items) {
      const document = /<html[\s>]|<!doctype/i.test(item.html);
      // 3.8: the template's home page goes into the site's home page: as its working copy when the home is live
      // (visitors keep the current one until Publish), or as its content when it is still a draft.
      const home = item.home ? next.find(p => p.slug === "" && !p.trashed) : undefined;
      if (home) {
        const fields = { mode: "html" as const, rawHtml: item.html, hideChrome: document, htmlForms: !!item.forms, title: loc(item.title), ...(item.description ? { description: loc(item.description) } : {}) };
        const updated: Page = home.status === "published"
          ? { ...home, staged: { ...(home.staged ?? {}), ...fields }, stagedBy: "super", stagedAt: new Date().toISOString() }
          : { ...home, ...fields };
        next = next.map(p => (p.id === home.id ? updated : p));
        created.push(updated);
        continue;
      }
      const page: Page = { ...blankPage(item.home ? "" : item.slug, item.title, item.html), hideChrome: document, ...(item.forms ? { htmlForms: true } : {}), ...(item.description ? { description: loc(item.description) } : {}) };
      page.slug = uniqueSlug(page.slug, page.id, next);
      created.push(page);
      next = [...next, page];
    }
    const fix = (html?: string) => (html ?? "").replace(/__EP_PAGE_(\d+)__/g, (_, n: string) => created[Number(n)] ? link(created[Number(n)].slug) : "#");
    next = next.map(p => {
      const i = created.findIndex(c => c.id === p.id);
      if (i < 0) return p;
      const fixed: Page = p.staged?.rawHtml !== undefined && p.status === "published" && items[i]?.home ? { ...p, staged: { ...p.staged, rawHtml: fix(p.staged.rawHtml) } } : { ...p, rawHtml: fix(p.rawHtml) };
      created[i] = fixed;
      return fixed;
    });
    return { next, result: created };
  });
}
/** Rewrites every page in one atomic update; `change` returns null to leave a page as it is. */
export async function mapPages(change: (page: Page) => Page | null): Promise<number> {
  return changePages(pages => {
    let n = 0;
    const next = pages.map(p => { const c = change(p); if (c) n++; return c ?? p; });
    return { next: n ? next : pages, result: n };
  });
}

/** Soft delete: pages land in the Trash (restorable). `force` removes forever. */
export async function deletePage(id: string, force = false): Promise<boolean> {
  const trashedAt = new Date().toISOString();
  return changePages(pages => {
    if (!pages.some(page => page.id === id)) return { next: pages, result: false };
    const next = force
      ? pages.filter(page => page.id !== id)
      : pages.map(page => page.id === id ? { ...page, trashed: true, trashedAt } : page);
    return { next, result: true };
  });
}

export async function restorePage(id: string): Promise<boolean> {
  return changePages(pages => {
    const page = pages.find(item => item.id === id);
    if (!page?.trashed) return { next: pages, result: false };
    const restored = { ...page, slug: uniqueSlug(page.slug, id, pages), trashed: undefined, trashedAt: undefined };
    return { next: pages.map(item => item.id === id ? restored : item), result: true };
  });
}

/** Copy a page as a new draft ("-copy" slug). */
export async function duplicatePage(id: string): Promise<Page | null> {
  const copyId = uid();
  const updatedAt = new Date().toISOString();
  return changePages<Page | null>(pages => {
    const source = pages.find(page => page.id === id);
    if (!source) return { next: pages, result: null };
    const slug = uniqueSlug((source.slug || "home") + "-copy", copyId, pages);
    const copy: Page = {
      ...structuredClone(source), id: copyId, slug, status: "draft", updatedAt,
      system: undefined, trashed: undefined, trashedAt: undefined, publishAt: undefined,
    };
    return { next: [...pages, copy], result: copy };
  });
}

// ─── Page revisions (version history) ──────────────────
export interface Revision {
  id: string;
  at: string;
  title: string;
  snapshot: Page;
}
const REV_KEY = (pageId: string) => `cms-rev-${pageId}.json`;
const MAX_REVISIONS = 25;

/** Snapshot the current stored page BEFORE it's overwritten, so the history always reflects previously-saved
 *  states (not the incoming one). Returns the id of the revision that holds the current state. */
/** A page as a version: its content and settings, without bookkeeping that changes on every save. */
function revisionShape(p: Page): string {
  const rest: Record<string, unknown> = { ...p };
  for (const k of ["updatedAt", "rev", "staged", "stagedBy", "stagedAt", "review", "lastPublishRevision"]) delete rest[k];
  const stable = (v: unknown): unknown => Array.isArray(v) ? v.map(stable) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => [k, stable((v as Record<string, unknown>)[k])])) : v;
  return JSON.stringify(stable(rest));
}

export async function snapshotRevision(pageId: string, state?: Page): Promise<string | undefined> {
  // `state`: a version to keep other than the stored page (3.7: the working copy before a restore replaces it).
  const current = state ?? (await getPages()).find((p) => p.id === pageId);
  if (!current) return;
  const revs = await readJsonDoc<Revision[]>(REV_KEY(pageId), []);
  const last = revs[0];
  // Skip if nothing changed since the last snapshot. 4.1: everything visitors get counts (description, SEO,
  // address, layout…), not only the blocks and title: three publishes that change only the description are three
  // versions, and Undo goes back one of them.
  if (last && revisionShape(last.snapshot) === revisionShape(current)) return last.id;
  const id = uid();
  const next: Revision[] = [
    { id, at: new Date().toISOString(), title: current.title.en || current.slug || "home", snapshot: current },
    ...revs,
  ].slice(0, MAX_REVISIONS);
  try {
    await writeJsonDoc(REV_KEY(pageId), next);
    return id;
  } catch {
    /* best effort */
  }
}

export async function getRevisions(pageId: string): Promise<Omit<Revision, "snapshot">[]> {
  const revs = await readJsonDoc<Revision[]>(REV_KEY(pageId), []);
  return revs.map(({ id, at, title }) => ({ id, at, title }));
}

export async function restoreRevision(pageId: string, revId: string): Promise<Page | null> {
  const revs = await readJsonDoc<Revision[]>(REV_KEY(pageId), []);
  const rev = revs.find((r) => r.id === revId);
  if (!rev) return null;
  await snapshotRevision(pageId); // preserve the current state before restoring
  const restored: Page = { ...rev.snapshot, id: pageId };
  await savePage(restored);
  return restored;
}

/**
 * 3.7: an older version comes back as the working copy; visitors see it only after Publish. The working copy it
 * replaces is kept in the history first (drafts are not versioned on every save), and the page keeps its current
 * address (an old address could belong to another page by now). `mayPublish`: see stagesEdits.
 */
export async function restoreRevisionToDraft(pageId: string, revId: string, by: string, mayPublish: boolean): Promise<Page | null> {
  const revs = await readJsonDoc<Revision[]>(REV_KEY(pageId), []);
  const rev = revs.find((r) => r.id === revId);
  if (!rev) return null;
  const before = (await getPages()).find((p) => p.id === pageId);
  if (!before) return null;
  const working = before.staged ? { ...before, ...Object.fromEntries(Object.entries(before.staged).filter(([, v]) => v !== undefined)) } as Page : before;
  await snapshotRevision(pageId, { ...working, staged: undefined });
  const s = rev.snapshot;
  const content = { title: s.title, description: s.description, blocks: s.blocks, mode: s.mode, rawHtml: s.rawHtml, rawHtmlI18n: s.rawHtmlI18n, hideChrome: s.hideChrome, seo: s.seo, ab: s.ab };
  const at = new Date().toISOString();
  const r = await savePageChecked(pageId, undefined, (cur) =>
    stagesEdits(cur, mayPublish)
      ? { ...cur, staged: { ...cur.staged, ...content }, stagedBy: by, stagedAt: at }
      : { ...cur, ...content, staged: undefined, stagedBy: undefined, stagedAt: undefined, updatedAt: at });
  return "page" in r ? r.page : null;
}

export function blankPage(slug: string, title: string, rawHtml?: string): Page {
  return {
    id: uid(),
    slug,
    status: "draft",
    title: { en: title, fr: title },
    description: { en: "", fr: "" },
    blocks: [],
    ...(rawHtml ? { mode: "html" as const, rawHtml, hideChrome: /<html[\s>]/i.test(rawHtml) } : {}),
    updatedAt: new Date().toISOString(),
  };
}

// ─── Theme ──────────────────────────────────────────────
export async function getTheme(): Promise<ThemeSettings> {
  const t = await readJsonDoc<ThemeSettings | null>(THEME, null);
  return t ?? DEFAULT_THEME;
}
export async function saveTheme(t: ThemeSettings): Promise<void> {
  await writeJsonDoc(THEME, t);
}

// ─── SEO ────────────────────────────────────────────────
const SEO = "cms-seo.json";

export async function getSeo(): Promise<SeoSettings> {
  const s = await readJsonDoc<SeoSettings | null>(SEO, null);
  if (!s) {
    // First run: mint an IndexNow key so instant indexing works out of the box.
    const seeded: SeoSettings = { ...DEFAULT_SEO, indexNowKey: randomUUID().replace(/-/g, "") };
    try {
      await writeJsonDoc(SEO, seeded);
    } catch {
      /* best effort */
    }
    return seeded;
  }
  if (!s.indexNowKey) s.indexNowKey = randomUUID().replace(/-/g, "");
  return { ...DEFAULT_SEO, ...s, business: { ...DEFAULT_SEO.business, ...s.business } };
}
export async function saveSeo(s: SeoSettings): Promise<void> {
  await writeJsonDoc(SEO, s);
}

// ─── Nav ────────────────────────────────────────────────
export async function getNav(): Promise<NavItem[]> {
  return seedIfEmpty(NAV, await readJsonDoc<NavItem[]>(NAV, []), seedNav);
}
export async function saveNav(items: NavItem[]): Promise<void> {
  await writeJsonDoc(NAV, items);
}

// ─── Settings ───────────────────────────────────────────
export async function getSettings(): Promise<SiteSettings> {
  const s = await readJsonDoc<SiteSettings | null>(SETTINGS, null);
  if (s) return s;
  const seeded = seedSettings();
  try {
    await writeJsonDoc(SETTINGS, seeded);
  } catch {
    /* best effort — see seedIfEmpty note */
  }
  return seeded;
}
export async function saveSettings(s: SiteSettings): Promise<void> {
  await writeJsonDoc(SETTINGS, s);
}

/** The site's active content locales — always includes the default language.
 *  Defaults to the built-in en/fr when the owner hasn't configured any. */
export async function getActiveLocales(): Promise<string[]> {
  const s = await getSettings();
  const clean = (Array.isArray(s.locales) ? s.locales : [])
    .map((l) => String(l).trim().toLowerCase())
    .filter((l) => /^[a-z]{2}(-[a-z]{2})?$/.test(l));
  const list = clean.length ? Array.from(new Set(clean)) : ["en", "fr"];
  return list.includes(defaultLocale) ? list : [defaultLocale, ...list];
}

// ─── Blog posts ─────────────────────────────────────────
export async function getPosts(): Promise<Post[]> {
  const posts = await readJsonDoc<Post[]>(POSTS, []);
  return posts.sort((a, b) => b.date.localeCompare(a.date));
}
export async function getPost(slug: string): Promise<Post | null> {
  return (await getPosts()).find((p) => p.slug === slug && !p.trashed) ?? null;
}
/** Whether this slug is already used by a different post. */
export async function postSlugTaken(slug: string, exceptId?: string): Promise<boolean> {
  return (await getPosts()).some((p) => p.slug === slug && p.id !== exceptId && !p.trashed);
}

/** Returns the slug actually stored — see savePage for why it may differ. */
export async function savePost(post: Post): Promise<string> {
  const slug = await atomicUpdate<Post[], string>(POSTS, [], posts => {
    const slug = uniqueSlug(post.slug, post.id, posts);
    const updated = { ...post, slug };
    const next = posts.some(item => item.id === post.id)
      ? posts.map(item => item.id === post.id ? updated : item)
      : [...posts, updated];
    return { next, result: slug };
  });
  post.slug = slug;
  return slug;
}
/** Saves many posts in one atomic update (imports). */
export async function savePosts(list: Post[]): Promise<string[]> {
  if (!list.length) return [];
  return atomicUpdate<Post[], string[]>(POSTS, [], posts => {
    let next = posts;
    const slugs: string[] = [];
    for (const post of list) {
      const slug = uniqueSlug(post.slug, post.id, next);
      const updated = { ...post, slug };
      next = next.some(item => item.id === post.id) ? next.map(item => item.id === post.id ? updated : item) : [...next, updated];
      slugs.push(slug);
    }
    return { next, result: slugs };
  });
}
/** Rewrites every post in one atomic update; `change` returns null to leave a post as it is. */
export async function mapPosts(change: (post: Post) => Post | null): Promise<number> {
  return atomicUpdate<Post[], number>(POSTS, [], posts => {
    let n = 0;
    const next = posts.map(p => { const c = change(p); if (c) n++; return c ?? p; });
    return n ? { next, result: n } : { result: 0 };
  });
}

/** Soft delete (Trash) — `force` removes forever. */
export async function deletePost(id: string, force = false): Promise<boolean> {
  const trashedAt = new Date().toISOString();
  return atomicUpdate<Post[], boolean>(POSTS, [], posts => {
    if (!posts.some(post => post.id === id)) return { next: posts, result: false };
    const next = force
      ? posts.filter(post => post.id !== id)
      : posts.map(post => post.id === id ? { ...post, trashed: true, trashedAt } : post);
    return { next, result: true };
  });
}

export async function restorePost(id: string): Promise<boolean> {
  return atomicUpdate<Post[], boolean>(POSTS, [], posts => {
    const post = posts.find(item => item.id === id);
    if (!post?.trashed) return { next: posts, result: false };
    const restored = { ...post, slug: uniqueSlug(post.slug, id, posts), trashed: undefined, trashedAt: undefined };
    return { next: posts.map(item => item.id === id ? restored : item), result: true };
  });
}

/** Copy a post as a new draft ("-copy" slug). */
export async function duplicatePost(id: string): Promise<Post | null> {
  const copyId = uid();
  return atomicUpdate<Post[], Post | null>(POSTS, [], posts => {
    const source = posts.find(post => post.id === id);
    if (!source) return { next: posts, result: null };
    const slug = uniqueSlug(source.slug + "-copy", copyId, posts);
    const copy: Post = {
      ...structuredClone(source), id: copyId, slug, status: "draft",
      trashed: undefined, trashedAt: undefined, publishAt: undefined,
    };
    return { next: [...posts, copy], result: copy };
  });
}
export function blankPost(slug: string, title: string): Post {
  return {
    id: uid(),
    slug,
    status: "draft",
    title: { en: title, fr: title },
    excerpt: { en: "", fr: "" },
    cover: "",
    body: { en: "<p></p>", fr: "<p></p>" },
    date: new Date().toISOString().slice(0, 10),
    author: "Admin",
  };
}

// ─── Media index (files live in R2) ─────────────────────
export async function getMedia(): Promise<MediaItem[]> {
  const m = await readJsonDoc<MediaItem[]>(MEDIA, []);
  return m.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
}
export async function addMedia(item: MediaItem): Promise<void> {
  await atomicUpdate<MediaItem[], void>(MEDIA, [], media => ({
    next: media.some(existing => existing.id === item.id) ? media : [...media, item],
    result: undefined,
  }));
}
/** Adds many media items in one atomic update (imports). */
export async function addMediaMany(items: MediaItem[]): Promise<void> {
  if (!items.length) return;
  await atomicUpdate<MediaItem[], void>(MEDIA, [], media => {
    const have = new Set(media.map(m => m.id));
    return { next: [...media, ...items.filter(i => !have.has(i.id))], result: undefined };
  });
}
export async function removeMedia(id: string): Promise<MediaItem | null> {
  return atomicUpdate<MediaItem[], MediaItem | null>(MEDIA, [], media => ({
    next: media.filter(item => item.id !== id),
    result: media.find(item => item.id === id) ?? null,
  }));
}
export async function setMediaAlt(id: string, alt: string): Promise<MediaItem | null> {
  return atomicUpdate<MediaItem[], MediaItem | null>(MEDIA, [], media => {
    const item = media.find(item => item.id === id);
    if (!item) return { next: media, result: null };
    const changed = { ...item, alt };
    return { next: media.map(item => item.id === id ? changed : item), result: changed };
  });
}

/** Normalises a folder path: lowercase-safe segments, no "..", at most 4 levels. */
export function cleanFolder(value: unknown): string {
  return String(value ?? "").split("/").map((p) => p.trim().replace(/[^\p{L}\p{N} _.-]/gu, "").slice(0, 40)).filter((p) => p && p !== "." && p !== "..").slice(0, 4).join("/");
}
export function cleanTags(value: unknown): string[] {
  const list = Array.isArray(value) ? value : String(value ?? "").split(",");
  return [...new Set(list.map((t) => String(t).trim().toLowerCase().slice(0, 32)).filter(Boolean))].slice(0, 20);
}
/** Edit title/alt/folder/tags of one item. */
export async function updateMedia(id: string, patch: { title?: string; alt?: string; folder?: string; tags?: string[] }): Promise<MediaItem | null> {
  return atomicUpdate<MediaItem[], MediaItem | null>(MEDIA, [], media => {
    const item = media.find(i => i.id === id);
    if (!item) return { next: media, result: null };
    const changed: MediaItem = {
      ...item,
      ...(patch.title !== undefined ? { title: String(patch.title).slice(0, 200) } : {}),
      ...(patch.alt !== undefined ? { alt: String(patch.alt).slice(0, 500) } : {}),
      ...(patch.folder !== undefined ? { folder: cleanFolder(patch.folder) } : {}),
      ...(patch.tags !== undefined ? { tags: cleanTags(patch.tags) } : {}),
    };
    return { next: media.map(i => i.id === id ? changed : i), result: changed };
  });
}
/** Move or tag many items in one write. */
export async function bulkUpdateMedia(ids: string[], change: { folder?: string; addTags?: string[] }): Promise<number> {
  const set = new Set(ids);
  return atomicUpdate<MediaItem[], number>(MEDIA, [], media => {
    let n = 0;
    const next = media.map(i => {
      if (!set.has(i.id)) return i;
      n++;
      return { ...i, ...(change.folder !== undefined ? { folder: cleanFolder(change.folder) } : {}), ...(change.addTags ? { tags: cleanTags([...(i.tags ?? []), ...change.addTags]) } : {}) };
    });
    return { next, result: n };
  });
}
/** Remove many items from the index in one write; returns the removed items (their blobs are deleted by the caller). */
export async function removeMediaMany(ids: string[]): Promise<MediaItem[]> {
  const set = new Set(ids);
  return atomicUpdate<MediaItem[], MediaItem[]>(MEDIA, [], media => ({ next: media.filter(i => !set.has(i.id)), result: media.filter(i => set.has(i.id)) }));
}

/** Store a semantic-search embedding on a media item. */
export async function setMediaEmbedding(id: string, embedding: number[]): Promise<void> {
  await setMediaEmbeddings({ [id]: embedding });
}

/** Bulk-store embeddings (single write) — used by the search reindex. */
export async function setMediaEmbeddings(map: Record<string, number[]>): Promise<void> {
  await atomicUpdate<MediaItem[], void>(MEDIA, [], media => ({
    next: media.map(item => Object.hasOwn(map, item.id) ? { ...item, embedding: map[item.id] } : item),
    result: undefined,
  }));
}
