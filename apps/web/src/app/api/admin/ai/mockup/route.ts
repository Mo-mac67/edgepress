import { NextResponse } from "next/server";
import { createHash, randomUUID } from "node:crypto";
import { getRole } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { blankPage, getPages, getSettings, getTheme, savePages, savePageChecked, snapshotRevision } from "@/lib/cms-store";
import { getMediaBlob, putMedia } from "@/lib/media-r2";
import { mediaExtension, mediaType } from "@/lib/media-security";
import { readBoundedBody, RequestBodyTooLarge } from "@/lib/request-body";
import { withStaged } from "@/lib/publishing";
import { getDesignDraft, saveDesignDraft } from "@/lib/design-draft";
import type { Chrome } from "@/lib/design-draft-types";
import { extractJson, visionComplete, AIBudgetError, AIDisabledError, AIUnavailableError, type VisionImage } from "@/lib/ai/engine";
import { fillImageSlots, htmlPrompt, mockupBlocks, mockupHtml, mockupPrompt, mockupSystemPrompt, mockupTheme, sectionPrompt, type MockupSite } from "@edgepress/core/mockup";
import { findBlock } from "@edgepress/core/block-tree";
import { isLocale } from "@/i18n/config";
import { isLive, stagesEdits, tx, type NavItem, type Page } from "@/lib/cms-types";

export const dynamic = "force-dynamic";
const MAX_IMAGE = 8 * 1024 * 1024;

/** A mockup image: checked by its bytes, stored once under its own hash (the editor shows it next to the canvas).
 *  4.1: kept private (mockup-src/, signed-in editors only) and out of the Media library: before the AI has looked
 *  at it, a design that may be confidential is never at a public address. */
async function storeImage(file: FormDataEntryValue | null): Promise<{ image: VisionImage; url: string } | null> {
  if (!(file instanceof File) || !file.size) return null;
  if (file.size > MAX_IMAGE) throw new Error("Each mockup image can be up to 8 MB");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = mediaType(bytes);
  if (!mime || !/^image\/(png|jpeg|webp|gif)$/.test(mime)) throw new Error("Mockups must be PNG, JPEG or WebP images");
  const key = `mockup-src/${createHash("sha256").update(bytes).digest("hex").slice(0, 32)}.${mediaExtension(mime)}`;
  await putMedia(key, bytes, mime);
  return { image: { bytes, mime }, url: `/api/media/${key}` };
}
async function loadImage(url: string | undefined): Promise<VisionImage | null> {
  // 4.1 private mockups, and the public ones of 4.0.
  const key = url?.match(/^\/api\/media\/((?:mockup-src\/)?[0-9a-f]{32}\.(png|jpeg|jpg|webp|gif))$/)?.[1];
  if (!key) return null;
  const blob = await getMediaBlob(key);
  return blob ? { bytes: blob.bytes, mime: blob.contentType } : null;
}
const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
/**
 * The header and footer the model read, as design-draft settings. Menu and footer labels link to pages that exist
 * (by address or title); contact details only fill what Site info leaves empty, since a generated mockup often
 * shows sample ones.
 */
function chromeFrom(site: MockupSite, pages: Page[], locale: string, current: { phone?: string; email?: string; address?: string; hours?: string }, bookingSlug: string | null) {
  const L = (v: string) => ({ en: "", fr: "", [locale]: v }) as Page["title"];
  const linkOf = (label: string): string | null => {
    const key = slugify(label), low = label.trim().toLowerCase();
    if (key === "home" || low === "home") return "";
    const p = pages.find((x) => !x.trashed && (x.slug === key || tx(x.title, locale).trim().toLowerCase() === low));
    return p ? p.slug : null;
  };
  const unlinked: string[] = [];
  const nav: NavItem[] = [];
  for (const label of site.menu) {
    const href = linkOf(label);
    if (href === null) unlinked.push(label);
    else nav.push({ id: randomUUID().slice(0, 8), label: L(label), href });
  }
  const chrome: Chrome = { ...site.chrome };
  if (chrome.headerCta && !chrome.headerCta.hidden) chrome.headerCta = { ...chrome.headerCta, href: bookingSlug !== null ? bookingSlug || "/" : site.headerButton ? linkOf(site.headerButton) ?? "" : "" };
  for (const k of ["phone", "email", "address", "hours"] as const) if (current[k]?.trim()) delete chrome[k];
  const columns = site.footerColumns.map((c) => ({ title: L(c.title), links: c.links.flatMap((l) => { const href = linkOf(l); if (href === null) { unlinked.push(l); return []; } return [{ label: L(l), href }]; }) })).filter((c) => c.links.length);
  if (columns.length) chrome.footerColumns = columns;
  const notes: string[] = [];
  const missing = [...new Set(unlinked)];
  if (missing.length) notes.push(`Menu or footer links with no page yet: ${missing.join(", ")}. Create those pages, then add them in Menus.`);
  if (site.social.length) notes.push(`The footer shows ${site.social.join(", ")}: add their addresses in Site info › Social links.`);
  return { chrome, nav: nav.length >= 2 ? nav : null, notes };
}

const fail = (e: unknown) => {
  const message = e instanceof Error ? e.message : "The mockup could not be read";
  const status = e instanceof AIDisabledError || e instanceof AIUnavailableError ? 400 : e instanceof AIBudgetError ? 429 : 502;
  return NextResponse.json({ error: message }, { status });
};

/**
 * Build pages from mockups (owner only). Nothing here changes the live site: pages are drafts, the mockup's
 * colours and fonts become the design draft, and a rebuilt section lands in the page's working copy.
 *   multipart { action: "page", desktop, mobile?, title, slug?, locale, mode: "blocks"|"html", design: "1"? }
 *   JSON { action: "section", pageId, blockId, locale }   one section again, from the page's stored mockup
 *   JSON { action: "menu", pages: [{ title, slug }] }      the menu of a multi-page mockup (design draft)
 *   JSON { action: "images", pageId, fills: [{ blockId, path, url }], logo? }   photos the browser cut out of the
 *        mockup (already in Media) into the page's empty image slots, and the logo into the design draft
 */
export async function POST(request: Request) {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Owner only" }, { status: 403 });

  if ((request.headers.get("content-type") ?? "").includes("application/json")) {
    const body = (await request.json().catch(() => ({}))) as { action?: string; pageId?: string; blockId?: string; locale?: string; pages?: { title?: string; slug?: string }[]; fills?: { blockId: string; path: (string | number)[]; url: string }[]; logo?: string };
    if (body.action === "images") {
      const stored = (await getPages()).find((p) => p.id === body.pageId);
      if (!stored) return NextResponse.json({ error: "Page not found" }, { status: 404 });
      let filled = 0;
      if (Array.isArray(body.fills) && body.fills.length) {
        // 4.1: the photos go into the working copy whenever the page is live (it may have been published while they
        // were being cut out): what visitors see changes only with Publish.
        const r = await savePageChecked(stored.id, undefined, (cur) => {
          if (cur.staged?.blocks || stagesEdits(cur, true)) { const f = fillImageSlots(withStaged(cur).blocks ?? [], body.fills!); filled = f.filled; return { ...cur, staged: { ...cur.staged, blocks: f.blocks }, stagedBy: cur.stagedBy ?? "Mockup", stagedAt: new Date().toISOString() }; }
          const f = fillImageSlots(cur.blocks, body.fills!); filled = f.filled;
          return { ...cur, blocks: f.blocks };
        });
        if (!("page" in r)) return NextResponse.json({ error: "The page could not be saved" }, { status: 409 });
      }
      let logo = false;
      if (typeof body.logo === "string" && /^\/api\/media\/[A-Za-z0-9._-]{1,80}$/.test(body.logo)) {
        const draft = await getDesignDraft();
        await saveDesignDraft({ brand: { chrome: { ...(draft?.brand?.chrome ?? {}), logo: body.logo } } }, "super", draft?.source ?? "Mockup");
        logo = true;
      }
      return NextResponse.json({ ok: true, filled, logo });
    }
    if (body.action === "menu") {
      const nav: NavItem[] = (body.pages ?? []).slice(0, 12).map((p) => ({ id: randomUUID().slice(0, 8), label: { en: "", fr: "", [String(body.locale ?? "en")]: String(p.title ?? "").slice(0, 60) } as NavItem["label"], href: String(p.slug ?? "").replace(/^\//, "") }));
      if (!nav.length) return NextResponse.json({ error: "No pages" }, { status: 400 });
      await saveDesignDraft({ nav }, "super", "Mockup");
      return NextResponse.json({ ok: true });
    }
    if (body.action !== "section") return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    const stored = (await getPages()).find((p) => p.id === body.pageId);
    if (!stored) return NextResponse.json({ error: "Page not found" }, { status: 404 });
    const page = withStaged(stored);
    const at = findBlock(page.blocks, String(body.blockId ?? ""));
    if (!at) return NextResponse.json({ error: "Section not found" }, { status: 404 });
    const desktop = await loadImage(page.mockup?.desktop);
    if (!desktop) return NextResponse.json({ error: "This page has no mockup to rebuild from" }, { status: 400 });
    const mobile = await loadImage(page.mockup?.mobile);
    const locale = isLocale(String(body.locale)) ? String(body.locale) : "en";
    const topIndex = at.parentId ? page.blocks.findIndex((b) => b.id === at.parentId) : at.index;
    try {
      const r = await visionComplete({ system: mockupSystemPrompt(), prompt: sectionPrompt({ locale, index: topIndex, outline: page.blocks.map((b) => b.type), current: at.block.data }), images: [desktop, ...(mobile ? [mobile] : [])], json: true, maxTokens: 3000 });
      const { blocks } = mockupBlocks(extractJson(r.text), locale);
      if (!blocks.length) return NextResponse.json({ error: "The AI did not return a section" }, { status: 502 });
      await logAudit({ action: "mockup_section", role: "super", detail: `${stored.slug || "home"} #${topIndex + 1}` });
      return NextResponse.json({ block: blocks[0], provider: r.provider });
    } catch (e) {
      return fail(e);
    }
  }

  let form: FormData;
  try {
    const raw = await readBoundedBody(request, 2 * MAX_IMAGE + 64 * 1024);
    form = await new Response(raw, { headers: { "Content-Type": request.headers.get("content-type") ?? "" } }).formData();
  } catch (error) {
    if (error instanceof RequestBodyTooLarge) return NextResponse.json({ error: "Each mockup image can be up to 8 MB" }, { status: 413 });
    return NextResponse.json({ error: "Invalid form data" }, { status: 400 });
  }
  if (form.get("action") !== "page") return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  const locale = isLocale(String(form.get("locale"))) ? String(form.get("locale")) : "en";
  const askedTitle = String(form.get("title") ?? "").trim().slice(0, 120);
  let title = askedTitle || "Page from mockup";
  const mode = form.get("mode") === "html" ? "html" : "blocks";
  let desktop: Awaited<ReturnType<typeof storeImage>>, mobile: Awaited<ReturnType<typeof storeImage>>;
  try {
    desktop = await storeImage(form.get("desktop"));
    mobile = await storeImage(form.get("mobile"));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Invalid image" }, { status: 415 });
  }
  if (!desktop) return NextResponse.json({ error: "Add the desktop mockup image" }, { status: 400 });
  const images = [desktop.image, ...(mobile ? [mobile.image] : [])];
  const mockup = { desktop: desktop.url, ...(mobile ? { mobile: mobile.url } : {}) };

  try {
    const existing = await getPages();
    // "home" is the site's home page (address "/"), the first page of a multi-page mockup.
    const askedSlug = slugify(String(form.get("slug") ?? ""));
    const slugFor = (t: string) => (askedSlug === "home" ? "" : askedSlug || slugify(t) || "mockup");
    let page: Page;
    let notes: string[] = [];
    let provider = "";
    let slots: { blockId: string; path: (string | number)[]; box: number[] }[] = [];
    let logoBox: number[] | null = null;
    if (mode === "html") {
      const r = await visionComplete({ system: "You are a senior front-end developer.", prompt: htmlPrompt({ locale, title: askedTitle, hasMobile: !!mobile }), images, maxTokens: 12000 });
      provider = r.provider;
      const html = mockupHtml(r.text);
      // No name given: the page takes the title the copy carries, never the image's file name.
      const own = html.match(/<title[^>]*>([^<]{1,120})<\/title>/i)?.[1]?.trim();
      if (!askedTitle && own) title = own;
      page = { ...blankPage(slugFor(title), title, html), hideChrome: true, mockup };
      notes = ["Exact copy: the page keeps its own HTML and CSS. Edit it as HTML, or rebuild it as blocks for the visual editor."];
    } else {
      const r = await visionComplete({ system: mockupSystemPrompt(), prompt: mockupPrompt({ locale, title: askedTitle, hasMobile: !!mobile }), images, json: true, maxTokens: 8000 });
      provider = r.provider;
      const answer = mockupBlocks(extractJson(r.text), locale);
      if (!answer.blocks.length) return NextResponse.json({ error: "The AI could not find sections in this image. Try a clearer or larger mockup." }, { status: 422 });
      if (!askedTitle && answer.pageTitle) title = answer.pageTitle;
      page = { ...blankPage(slugFor(title), title), blocks: answer.blocks, mockup };
      page.title = { en: "", fr: "", [locale]: title } as Page["title"];
      notes = answer.notes;
      slots = answer.slots;
      if (form.get("design") === "1") {
        const hasBooking = answer.blocks.some((b) => b.type === "booking");
        const settings = await getSettings();
        const c = chromeFrom(answer.site, [...existing, page], locale, settings, hasBooking ? page.slug : null);
        await saveDesignDraft({
          theme: mockupTheme(answer.design, await getTheme()),
          ...(c.nav ? { nav: c.nav } : {}),
          // The starter's footer line ("This site runs on EdgePress.") does not belong to the mockup's site.
          brand: { ...(answer.site.brandName ? { brandName: answer.site.brandName } : {}), footerTagline: { en: "", fr: "", [locale]: "" } as Page["title"], chrome: c.chrome },
        }, "super", "Mockup");
        logoBox = answer.site.logoBox ?? null;
        notes.unshift("The mockup's colours, fonts, header and footer are a design draft: check them in Appearance, then Publish design.");
        notes.push(...c.notes);
      }
    }
    const wanted = page.slug;
    // New pages are drafts. A page with this address that is live (or scheduled, or holding a working copy) gets
    // the mockup as its working copy, like a team member's change; a plain draft is replaced after its current
    // content is kept in its version history.
    const same = existing.find((p) => p.slug === wanted && !p.trashed);
    let saved: Page;
    if (same && stagesEdits(same, false)) {
      const r = await savePageChecked(same.id, undefined, (cur) => ({ ...cur, staged: { ...cur.staged, title: page.title, blocks: page.blocks, mode: page.mode, rawHtml: page.rawHtml, hideChrome: page.hideChrome }, stagedBy: "Mockup", stagedAt: new Date().toISOString(), mockup }));
      if (!("page" in r)) throw new Error("The page could not be saved");
      saved = r.page;
      notes.unshift(isLive(same) ? "A live page already uses this address: the mockup is its unpublished working copy." : "A scheduled page already uses this address: the mockup is its working copy, and the scheduled version stays as it is.");
    } else {
      if (same) {
        await snapshotRevision(same.id);
        notes.unshift("A draft already used this address: it now holds the mockup, and its earlier content is in Version history.");
      }
      const [slug] = await savePages([same ? { ...same, ...page, id: same.id, slug: same.slug, system: same.system, status: "draft" } : page]);
      saved = { ...page, ...(same ? { id: same.id } : {}), slug };
    }
    await logAudit({ action: "mockup_page", role: "super", detail: `${saved.slug || "home"} (${mode}, ${provider})` });
    return NextResponse.json({ page: { id: saved.id, slug: saved.slug, title: tx(page.title, locale) }, notes, provider, slots, logoBox });
  } catch (e) {
    return fail(e);
  }
}
