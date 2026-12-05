import "server-only";
import { getAdminAccess } from "./admin-auth";
import { logAudit } from "./audit-store";
import { getPages, getPosts, getSettings, restoreRevision, savePage, savePost, snapshotRevision } from "./cms-store";
import type { Page, Post } from "./cms-types";

/**
 * 3.5 publishing flow: draft → private preview → approval → publish → one-click rollback.
 * With "Require approval" on, team members' saves never change what visitors see: a draft stays a draft and
 * edits to a live page are kept as staged changes until the owner approves them.
 */
export const STAGED_FIELDS = ["title", "description", "slug", "blocks", "mode", "rawHtml", "rawHtmlI18n", "hideChrome", "htmlForms", "htmlScripts", "seo", "ab"] as const;

export const POST_STAGED_FIELDS = ["title", "excerpt", "cover", "body", "author", "categories", "tags"] as const;

export function withStaged<T extends Page | Post>(item: T): T {
  if (!item.staged) return item;
  // Fields a working copy left unset (undefined) keep the live value.
  const staged = Object.fromEntries(Object.entries(item.staged).filter(([, v]) => v !== undefined));
  return { ...item, ...staged };
}

/** True when the signed-in user may publish directly. */
export async function canPublish(): Promise<boolean> {
  const access = await getAdminAccess();
  if (!access) return false;
  if (access.role === "super") return true;
  return !(await getSettings()).requireApproval;
}

/** Applies an approval-required save by a team member: returns the page to store. */
export function gateSave<T extends Page | Post>(existing: T, merged: T, by: string): T {
  const at = new Date().toISOString();
  const live = existing.status === "published" && !existing.trashed;
  if (live) {
    const staged: Record<string, unknown> = {};
    const fields: readonly string[] = "blocks" in existing ? STAGED_FIELDS : POST_STAGED_FIELDS;
    for (const k of fields) staged[k] = (merged as unknown as Record<string, unknown>)[k];
    return { ...existing, staged, review: { state: "requested", by, at } };
  }
  const wantsLive = merged.status === "published" || (!!merged.publishAt && merged.publishAt !== existing.publishAt);
  return { ...merged, status: "draft", publishAt: existing.publishAt, ...(wantsLive ? { review: { state: "requested" as const, by, at } } : {}) };
}

export async function awaitingApproval(): Promise<{ pages: Page[]; posts: Post[] }> {
  const [pages, posts] = await Promise.all([getPages(), getPosts()]);
  const waiting = <T extends Page | Post>(x: T) => !x.trashed && x.review?.state === "requested";
  return { pages: pages.filter(waiting), posts: posts.filter(waiting) };
}

export async function approvePost(id: string): Promise<Post | null> {
  const post = (await getPosts()).find((p) => p.id === id);
  if (!post) return null;
  const next: Post = { ...withStaged(post), status: "published", staged: undefined, review: undefined };
  await savePost(next);
  await logAudit({ action: "post_approve", role: "super", detail: post.slug });
  return next;
}
export async function rejectPost(id: string, note?: string): Promise<Post | null> {
  const post = (await getPosts()).find((p) => p.id === id);
  if (!post) return null;
  const next: Post = { ...post, staged: undefined, review: { state: "changes-requested", at: new Date().toISOString(), note: note?.slice(0, 500) } };
  await savePost(next);
  await logAudit({ action: "post_reject", role: "super", detail: post.slug });
  return next;
}

async function findPage(id: string): Promise<Page | null> {
  return (await getPages()).find((p) => p.id === id) ?? null;
}

/** Owner approves: staged changes (or the draft) go live; the previous state is kept for rollback. */
export async function approvePage(id: string): Promise<Page | null> {
  const page = await findPage(id);
  if (!page) return null;
  const before = await snapshotRevision(id);
  const next: Page = { ...withStaged(page), status: "published", staged: undefined, review: undefined, lastPublishRevision: before };
  await savePage(next);
  await logAudit({ action: "page_approve", role: "super", detail: page.slug || "home" });
  return next;
}

export async function rejectPage(id: string, note?: string): Promise<Page | null> {
  const page = await findPage(id);
  if (!page) return null;
  const next: Page = { ...page, staged: undefined, review: { state: "changes-requested", at: new Date().toISOString(), note: note?.slice(0, 500) } };
  await savePage(next);
  await logAudit({ action: "page_reject", role: "super", detail: page.slug || "home" });
  return next;
}

/** Puts the page back to how it was before the last approved publish. */
export async function rollbackLastPublish(id: string): Promise<Page | null> {
  const page = await findPage(id);
  if (!page?.lastPublishRevision) return null;
  const restored = await restoreRevision(id, page.lastPublishRevision);
  if (!restored) return null;
  const next = { ...restored, lastPublishRevision: undefined };
  await savePage(next);
  await logAudit({ action: "page_rollback", role: "super", detail: page.slug || "home" });
  return next;
}
