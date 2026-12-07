import { NextResponse } from "next/server";
import { getRole, hasAdminTab, getAdminUsername } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { deletePage, getPages, savePage, savePageChecked, snapshotRevision } from "@/lib/cms-store";
import { pingIndexNow } from "@/lib/seo";
import { isLive, stagesEdits, type Page } from "@/lib/cms-types";
import { cleanBlocks } from "@edgepress/core/block-clean";
import { canPublish, gateSave, withStaged } from "@/lib/publishing";

/** Validate the per-locale HTML map: locale-keyed strings, each capped, at most
 *  a sane number of locales. Returns undefined when the field wasn't sent. */
function sanitizeRawI18n(v: unknown): Record<string, string> | undefined {
  if (v == null || typeof v !== "object" || Array.isArray(v)) return undefined;
  const out: Record<string, string> = {};
  for (const [loc, html] of Object.entries(v as Record<string, unknown>).slice(0, 24)) {
    if (/^[a-z]{2}(-[a-z]{2})?$/i.test(loc) && typeof html === "string") out[loc] = html.slice(0, 900_000);
  }
  return Object.keys(out).length ? out : undefined;
}

type Intent = "draft" | "publish" | "discard" | "unpublish";
type Content = NonNullable<Page["staged"]>;

/** The content fields the request sends, cleaned (absent fields stay absent). */
function contentFrom(body: Partial<Page> & Record<string, unknown>, existing: Page, owner = false): Content {
  const c: Content = {};
  if (body.title && typeof body.title === "object") c.title = body.title as Page["title"];
  if (body.description && typeof body.description === "object") c.description = body.description as Page["description"];
  if (typeof body.slug === "string" && !existing.system) c.slug = body.slug.trim().toLowerCase().replace(/[^a-z0-9/-]/g, "-").replace(/^\/+|\/+$/g, "");
  if (Array.isArray(body.blocks)) c.blocks = cleanBlocks(body.blocks);
  if (body.mode === "html" || body.mode === "blocks") c.mode = body.mode;
  if (typeof body.rawHtml === "string") c.rawHtml = body.rawHtml.slice(0, 900_000);
  // Empty values clear (an absent one would let a working copy fall back to the live value).
  if ("rawHtmlI18n" in body) c.rawHtmlI18n = sanitizeRawI18n(body.rawHtmlI18n) ?? {};
  if (typeof body.hideChrome === "boolean") c.hideChrome = body.hideChrome;
  if (typeof body.htmlForms === "boolean") c.htmlForms = body.htmlForms;
  // Running an imported page's own scripts (isolated) is the owner's decision.
  if (typeof body.htmlScripts === "boolean" && owner) c.htmlScripts = body.htmlScripts;
  if (body.seo && typeof body.seo === "object") {
    const seo = body.seo as NonNullable<Page["seo"]>;
    c.seo = {
      ogImage: typeof seo.ogImage === "string" ? seo.ogImage : existing.seo?.ogImage,
      keywords: typeof seo.keywords === "string" ? seo.keywords : existing.seo?.keywords,
      noindex: typeof seo.noindex === "boolean" ? seo.noindex : existing.seo?.noindex,
    };
  }
  if (body.ab && Array.isArray((body.ab as Page["ab"])?.headlines)) {
    const headlines = (body.ab as NonNullable<Page["ab"]>).headlines.map((h: unknown) => String(h).slice(0, 200)).filter((h: string) => h.trim()).slice(0, 6);
    c.ab = { headlines };
  }
  return c;
}
const publishAtFrom = (body: Record<string, unknown>, existing: Page) =>
  body.publishAt === null ? undefined : typeof body.publishAt === "string" && body.publishAt ? body.publishAt : existing.publishAt;

/** What the editor needs back: the working copy and where it stands. */
function editorView(page: Page) {
  return { page: withStaged(page), rev: page.rev ?? 0, live: isLive(page), hasDraft: !!page.staged, review: page.review, stagedBy: page.stagedBy, stagedAt: page.stagedAt, canUndoPublish: !!page.lastPublishRevision };
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await hasAdminTab("pages"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const pages = await getPages();
  const existing = pages.find((p) => p.id === id);
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const body = (await request.json().catch(() => null)) as (Partial<Page> & Record<string, unknown>) | null;
  if (!body) return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  const intent = (["draft", "publish", "discard", "unpublish"] as const).find((i) => i === body.intent) as Intent | undefined;
  if (intent) return saveWithIntent(id, existing, body, intent);

  const merged: Page = {
    ...existing,
    title: body.title ?? existing.title,
    description: body.description ?? existing.description,
    // Partial updates (e.g. restore, schedule) must not flip publish state.
    status: body.status === "draft" ? "draft" : body.status === "published" ? "published" : existing.status,
    blocks: Array.isArray(body.blocks) ? cleanBlocks(body.blocks) : existing.blocks,
    mode: body.mode === "html" ? "html" : body.mode === "blocks" ? "blocks" : existing.mode,
    rawHtml: typeof body.rawHtml === "string" ? body.rawHtml.slice(0, 900_000) : existing.rawHtml,
    // Per-locale HTML overrides (empty object clears them; absent field keeps them).
    rawHtmlI18n: "rawHtmlI18n" in body ? sanitizeRawI18n(body.rawHtmlI18n) : existing.rawHtmlI18n,
    hideChrome: typeof body.hideChrome === "boolean" ? body.hideChrome : existing.hideChrome,
    // System pages keep their slug; custom pages may be re-slugged.
    slug: existing.system ? existing.slug : (body.slug ?? existing.slug),
    // Scheduled publishing (ISO datetime or null to clear).
    publishAt: publishAtFrom(body, existing),
  };
  // Restore from Trash via trashed:false.
  if (body.trashed === false) {
    merged.trashed = undefined;
    merged.trashedAt = undefined;
  }
  const content = contentFrom(body, existing, (await getRole()) === "super");
  if ("htmlForms" in content) merged.htmlForms = content.htmlForms;
  if ("htmlScripts" in content) merged.htmlScripts = content.htmlScripts;
  if ("ab" in content) merged.ab = content.ab;
  if (content.seo) merged.seo = content.seo;
  // Require approval: a team member's save never changes the live page (see lib/publishing.ts).
  const gated = !(await canPublish());
  if (gated) {
    const next = gateSave(existing, merged, String(await getAdminUsername() ?? "member"));
    await savePage(next);
    await logAudit({ action: "page_submit", role: await getRole(), detail: existing.slug || "home" });
    return NextResponse.json({ page: next, pendingApproval: next.review?.state === "requested" });
  }
  // The owner's own save of a live page replaces any staged changes it was reviewing.
  if (merged.staged && merged.status === "published" && body.blocks) { merged.staged = undefined; merged.review = undefined; merged.stagedBy = undefined; merged.stagedAt = undefined; }
  await snapshotRevision(id); // version history: capture the pre-save state
  // Renaming to an address another page already uses would have made one of
  // them unreachable; the store hands back the slug it actually used so the
  // editor can say so rather than quietly showing the wrong URL.
  const requestedSlug = merged.slug;
  const storedSlug = await savePage(merged);
  await logAudit({ action: "page_save", role: await getRole(), detail: storedSlug || "home" });
  // Instant indexing: notify search engines when a page goes (or stays) live.
  if (merged.status === "published") await pingIndexNow(storedSlug);
  return NextResponse.json({
    page: merged,
    ...(storedSlug !== requestedSlug
      ? { slugChanged: { requested: requestedSlug, used: storedSlug } }
      : {}),
  });
}

/**
 * 3.7 editor saves. "draft" keeps the working copy (a live page's visitors see nothing of it), "publish" puts it
 * live (or, for a team member when approval is required, asks the owner), "discard" drops the working copy,
 * "unpublish" takes the page offline. `base` is the page revision the editor started from: if someone else saved
 * in between, nothing is written and the editor is shown their version (409).
 */
async function saveWithIntent(id: string, existing: Page, body: Partial<Page> & Record<string, unknown>, intent: Intent) {
  const owner = await canPublish();
  const by = String((await getAdminUsername()) ?? "member");
  const base = typeof body.base === "number" && Number.isFinite(body.base) ? body.base : undefined;
  const content = contentFrom(body, existing, (await getRole()) === "super");
  const now = new Date().toISOString();
  if (intent === "unpublish" && !owner) return NextResponse.json({ error: "Taking a live page offline needs the owner's approval" }, { status: 403 });
  // Version history keeps what visitors saw before a publish or an unpublish (an unpublish makes the working copy
  // the page's content, so the live version would otherwise be gone).
  let revision: string | undefined;
  if ((intent === "publish" || intent === "unpublish") && owner) revision = await snapshotRevision(id);

  const result = await savePageChecked(id, base, (cur) => {
    // Live pages, pages in the Trash that were live, due schedules and (for team members) scheduled drafts keep
    // edits in the working copy; see stagesEdits.
    const staging = stagesEdits(cur, owner);
    const working: Page = { ...withStaged(cur), ...content };
    const adopt = { staged: undefined, stagedBy: undefined, stagedAt: undefined };
    switch (intent) {
      case "draft":
        if (staging) return { ...cur, staged: { ...cur.staged, ...content }, stagedBy: by, stagedAt: now };
        // A draft: the owner edits it directly (and may schedule it); a team member cannot change the schedule.
        return owner
          ? { ...working, ...adopt, publishAt: publishAtFrom(body, cur), updatedAt: now }
          : { ...cur, ...content, updatedAt: now };
      case "discard":
        // Dropping the working copy also withdraws a request for approval that was made from it.
        return { ...cur, ...adopt, review: undefined };
      case "unpublish":
        return { ...working, ...adopt, status: "draft", publishAt: undefined, updatedAt: now };
      case "publish":
        if (!owner) {
          const review = { state: "requested" as const, by, at: now };
          return staging
            ? { ...cur, staged: { ...cur.staged, ...content }, stagedBy: by, stagedAt: now, review }
            : { ...cur, ...content, status: "draft", review, updatedAt: now };
        }
        return { ...working, status: "published", publishAt: undefined, staged: undefined, stagedBy: undefined, stagedAt: undefined, review: undefined, lastPublishRevision: revision ?? cur.lastPublishRevision, updatedAt: now };
    }
  });
  if ("missing" in result) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if ("conflict" in result) {
    return NextResponse.json({ error: "This page was changed by someone else since you opened it", conflict: true, ...editorView(result.conflict) }, { status: 409 });
  }
  const page = result.page;
  if (intent !== "draft") await logAudit({ action: intent === "publish" ? (owner ? "page_publish" : "page_submit") : `page_${intent}`, role: await getRole(), detail: page.slug || "home" });
  if (intent === "publish" && owner) await pingIndexNow(page.slug);
  const requested = content.slug ?? withStaged(existing).slug;
  return NextResponse.json({
    ...editorView(page),
    pendingApproval: page.review?.state === "requested",
    ...(intent === "publish" && owner && requested !== undefined && page.slug !== requested ? { slugChanged: { requested, used: page.slug } } : {}),
  });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await hasAdminTab("pages"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  // Default: move to Trash (restorable). ?force=1 deletes forever.
  const force = new URL(req.url).searchParams.get("force") === "1";
  const target = (await getPages()).find((p) => p.id === id);
  // 4.1: "live" includes a scheduled page whose time has come (isLive), not only status "published".
  if (target && isLive(target) && !(await canPublish())) return NextResponse.json({ error: "Removing a live page needs the owner's approval" }, { status: 403 });
  const ok = await deletePage(id, force);
  if (ok) await logAudit({ action: force ? "page_delete_forever" : "page_trash", role: await getRole(), detail: id });
  return NextResponse.json({ ok });
}
