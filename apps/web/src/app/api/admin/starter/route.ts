import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { getRole } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { addMedia, getSettings } from "@/lib/cms-store";
import { writeJsonDoc } from "@/lib/storage";
import { putMedia } from "@/lib/media-r2";
import { generateImage, getAIConfig } from "@/lib/ai/engine";
import { importTemplate } from "@/lib/template-store";
import { STARTER_PENDING as PENDING, STARTERS, starterTemplate, type StarterId } from "@/lib/starter-templates";

export const dynamic = "force-dynamic";

/** Images for a starter: generated with Workers AI when AI is on; the template works without them. */
async function makeImage(prompt: string, label: string): Promise<string | null> {
  try {
    const bytes = await generateImage(prompt);
    const id = randomUUID().slice(0, 12);
    const key = `${id}.png`;
    await putMedia(key, bytes, "image/png");
    await addMedia({ id, key, url: `/api/media/${key}`, filename: `${label}.png`, size: bytes.length, kind: "image", uploadedAt: new Date().toISOString(), folder: "starter", alt: prompt.split(",")[0] });
    return `/api/media/${key}`;
  } catch {
    return null;
  }
}

export async function GET() {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Owner only" }, { status: 403 });
  return NextResponse.json({ starters: STARTERS.map(({ id, name, description, accent }) => ({ id, name, description, accent })) });
}

/** Applies a starter site: theme, menu and pages (as published system-free pages), plus AI images if available. */
export async function POST(req: Request) {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Owner only" }, { status: 403 });
  const body = (await req.json().catch(() => null)) as { id?: string; brandName?: string; images?: boolean } | null;
  const starter = STARTERS.find((s) => s.id === body?.id);
  if (!starter) return NextResponse.json({ error: "Unknown template" }, { status: 400 });
  const brand = String(body?.brandName ?? "").trim() || (await getSettings()).brandName || "";
  const tpl = starterTemplate(starter.id as StarterId, brand.slice(0, 80));
  const home = tpl.pages.find((p) => p.slug === "");
  let images = 0;
  const ai = body?.images !== false && (await getAIConfig()).enabled;
  if (ai && home) {
    const heroUrl = await makeImage(starter.hero, `${starter.id}-hero`);
    const heroBlock = home.blocks.find((x) => x.type === "hero");
    if (heroUrl && heroBlock) { heroBlock.data.image = heroUrl; images++; }
    if (starter.id === "atelier") {
      const shots = (await Promise.all(["minimal brand identity mockup, editorial", "elegant website design on a laptop, studio light", "art-directed product photograph, soft shadows"].map((p, i) => makeImage(p, `atelier-work-${i + 1}`)))).filter(Boolean) as string[];
      images += shots.length;
      for (const p of tpl.pages) for (const blk of p.blocks) if (blk.type === "gallery") blk.data.items = shots.map((image, i) => ({ image, title: { en: `Project ${i + 1}`, fr: `Projet ${i + 1}` }, caption: { en: "", fr: "" } }));
    }
  }
  // A gallery with no images would render empty: drop it.
  for (const p of tpl.pages) p.blocks = p.blocks.filter((blk) => blk.type !== "gallery" || ((blk.data.items as unknown[]) ?? []).length > 0);
  // Starter pages are DRAFTS with their own ids; the live site is untouched until the owner publishes the design
  // (POST /api/admin/starter/publish), which moves same-address live pages to the Trash (restorable).
  const intended: Record<string, string> = Object.fromEntries(tpl.pages.map((p) => [p.id, p.slug]));
  const navBackup = tpl.nav; const themeBackup = tpl.theme;
  tpl.nav = undefined as never; tpl.theme = undefined as never; // menu and theme change only on publish
  try {
    const { pages } = await importTemplate(tpl);
    await writeJsonDoc(PENDING, { intended, nav: navBackup, theme: themeBackup, at: new Date().toISOString() });
    await logAudit({ action: "starter_applied", role: "super", detail: `${starter.id}: ${pages} pages, ${images} images` });
    return NextResponse.json({ ok: true, pages, images });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Could not apply the template" }, { status: 422 });
  }
}
