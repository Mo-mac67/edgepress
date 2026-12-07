import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { aiReady } from "@/lib/ai/engine";
import { translatePage } from "@/lib/ai/features";
import { getActiveLocales, getPages, savePage } from "@/lib/cms-store";
import { translateSections } from "@/lib/section-library";
import type { Block, Page } from "@/lib/cms-types";

/** Translate every page into the target locale (additive — each page's other
 *  locales are untouched). Best-effort per page so one failure doesn't abort. */
export async function POST(request: Request) {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!(await aiReady())) return NextResponse.json({ error: "AI isn't available yet. On Cloudflare, activate Workers AI once in your dashboard (Workers & Pages → AI) — it's free — then redeploy, or add your own AI key in the AI tab." }, { status: 400 });
  const body = await request.json().catch(() => ({}));
  const to = String(body.to ?? "");
  const from = String(body.from ?? "en");
  if (!(await getActiveLocales()).includes(to) || from === to) {
    return NextResponse.json({ error: "Invalid target locale" }, { status: 422 });
  }
  const pages = await getPages();
  let translated = 0;
  for (const p of pages) {
    try {
      await savePage(await translatePage(p, from, to));
      translated++;
    } catch {
      /* skip this page, keep going */
    }
  }
  // 4.0: and every synced section of the library (their words are not on the pages).
  const shell = { id: "section", slug: "section", title: { en: "", fr: "" } } as unknown as Page;
  const sections = await translateSections("all", async (blocks: Block[]) => (await translatePage({ ...shell, blocks }, from, to)).blocks, { asDraft: false, by: "super" });
  await logAudit({ action: "translate_site", role: await getRole(), detail: `${from}->${to}: ${translated} pages, ${sections} sections` });
  return NextResponse.json({ ok: true, translated, sections });
}
