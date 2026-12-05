import { NextResponse } from "next/server";
import { cleanBlocks } from "@edgepress/core/block-clean";
import { blankPage, getPages, savePage, savePageChecked } from "@/lib/cms-store";
import { getJob, updateJob } from "@/lib/clone-store";
import type { Localized, Page } from "@/lib/cms-types";
import { isLocale } from "@/i18n/config";
import { ownerJson } from "../../guard";

export const dynamic = "force-dynamic";

/**
 * One cloned page (3.8), sent alone so each request stays small. Every page arrives as a draft; the source's home
 * page goes into this site's home page as its working copy when the home is live (visitors keep the current one
 * until Publish). Blocks pass the same checks as an editor save.
 */
export async function POST(request: Request) {
  const r = await ownerJson<{ jobId?: string; locale?: string; page?: { n?: number; slug?: string; home?: boolean; replace?: boolean; title?: string; description?: string; blocks?: unknown[]; ogImage?: string; noindex?: boolean } }>(request, 3 * 1024 * 1024);
  if ("error" in r) return r.error;
  const { jobId, page: p } = r.body;
  if (!jobId || !(await getJob(jobId))) return NextResponse.json({ error: "No such job" }, { status: 404 });
  if (!p || !Array.isArray(p.blocks)) return NextResponse.json({ error: "Missing page" }, { status: 400 });
  const locale = isLocale(String(r.body.locale)) ? String(r.body.locale) : "en";
  const loc = (v: unknown) => ({ en: "", fr: "", [locale]: String(v ?? "").slice(0, 300) }) as Localized;
  const blocks = cleanBlocks(p.blocks, 400);
  const title = String(p.title ?? "").slice(0, 120) || "Page";
  const ogImage = typeof p.ogImage === "string" && /^(\/api\/media\/|https:\/\/)/.test(p.ogImage) ? p.ogImage.slice(0, 500) : undefined;
  const seo = { ...(ogImage ? { ogImage } : {}), ...(p.noindex ? { noindex: true } : {}) };
  let saved: Page;
  const slugWanted = String(p.slug ?? "").toLowerCase().replace(/[^a-z0-9/-]+/g, "-").replace(/^[-/]+|[-/]+$/g, "").slice(0, 120);
  if (p.home || (p.replace && slugWanted)) {
    const home = (await getPages()).find((x) => x.slug === (p.home ? "" : slugWanted) && !x.trashed);
    if (home) {
      const fields = { mode: "blocks" as const, blocks, title: loc(title), description: loc(p.description), seo: { ...home.seo, ...seo } };
      const res = await savePageChecked(home.id, undefined, (cur) => (cur.status === "published"
        ? { ...cur, staged: { ...(cur.staged ?? {}), ...fields }, stagedBy: r.by, stagedAt: new Date().toISOString() }
        : { ...cur, ...fields }));
      if (!("page" in res)) return NextResponse.json({ error: "The home page could not be saved" }, { status: 409 });
      saved = res.page;
    } else {
      saved = { ...blankPage(p.home ? "" : slugWanted, title), blocks, title: loc(title), description: loc(p.description), seo };
      await savePage(saved);
    }
  } else {
    const slug = String(p.slug ?? "").toLowerCase().replace(/[^a-z0-9/-]+/g, "-").replace(/^[-/]+|[-/]+$/g, "").slice(0, 120) || `page-${Number(p.n) || 1}`;
    saved = { ...blankPage(slug, title), blocks, title: loc(title), description: loc(p.description), seo };
    await savePage(saved);
  }
  await updateJob(jobId, { results: { pages: [{ n: Number(p.n) || 0, id: saved.id, slug: saved.slug, title, home: !!p.home, exact: blocks.filter((b) => b.type === "section").length, native: blocks.filter((b) => b.type !== "section").length }] } });
  return NextResponse.json({ id: saved.id, slug: saved.slug, staged: (!!p.home || !!p.replace) && saved.status === "published" && !!saved.staged });
}
