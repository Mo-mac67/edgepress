import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { getActiveLocales, getPages, savePageChecked } from "@/lib/cms-store";
import { withStaged } from "@/lib/publishing";
import { stagesEdits } from "@/lib/cms-types";
import { translatePage } from "@/lib/ai/features";
import { translateSections } from "@/lib/section-library";
import { syncedRefs } from "@edgepress/core/sections";
import type { Block } from "@/lib/cms-types";

/** Translate a page's content from one locale into another (additive — the
 *  source locale is untouched; the page keeps its current status). */
export async function POST(request: Request) {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const from = String(body.from ?? "en");
  const to = String(body.to ?? "fr");
  const active = await getActiveLocales();
  if (!active.includes(from) || !active.includes(to) || from === to) {
    return NextResponse.json({ error: "Invalid locales" }, { status: 422 });
  }
  const page = (await getPages()).find((p) => p.id === body.pageId);
  if (!page) return NextResponse.json({ error: "Page not found" }, { status: 404 });

  try {
    // 3.7: the translation goes into the working copy; a live page shows it after Publish.
    const translated = await translatePage(withStaged(page), from, to);
    const content = { title: translated.title, description: translated.description, blocks: translated.blocks, rawHtmlI18n: translated.rawHtmlI18n, i18n: translated.i18n };
    const r = await savePageChecked(page.id, undefined, (cur) => {
      const { i18n, ...staged } = content;
      return stagesEdits(cur, true)
        ? { ...cur, i18n, staged: { ...cur.staged, ...staged }, stagedBy: "super", stagedAt: new Date().toISOString() }
        : { ...withStaged(cur), ...content, staged: undefined, stagedBy: undefined, stagedAt: undefined, updatedAt: new Date().toISOString() };
    });
    if (!("page" in r)) return NextResponse.json({ error: "Page not found" }, { status: 404 });
    // 4.0: the synced sections on the page are translated too, as their working copies (published with the page).
    const refs = syncedRefs(translated.blocks ?? []);
    const sections = refs.length ? await translateSections(refs, async (blocks: Block[]) => (await translatePage({ ...page, title: { en: "", fr: "" }, description: { en: "", fr: "" }, blocks }, from, to)).blocks, { asDraft: true, by: "super" }) : 0;
    await logAudit({ action: "ai_translate", role: await getRole(), detail: `${page.slug || "home"} ${from}→${to}${sections ? ` (+${sections} synced sections)` : ""}` });
    return NextResponse.json({ page: withStaged(r.page), rev: r.page.rev ?? 0, hasDraft: !!r.page.staged, sections });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Translation failed" }, { status: 502 });
  }
}
