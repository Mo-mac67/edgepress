import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { aiReady } from "@/lib/ai/engine";
import { internalLinkIdeas } from "@/lib/ai/features";
import { getPages } from "@/lib/cms-store";
import { isLive, tx } from "@/lib/cms-types";

export async function POST(request: Request) {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!(await aiReady())) return NextResponse.json({ error: "AI isn't available yet. On Cloudflare, activate Workers AI once in your dashboard (Workers & Pages → AI) — it's free — then redeploy, or add your own AI key in the AI tab." }, { status: 400 });
  const body = await request.json().catch(() => ({}));
  const text = String(body.text ?? "").trim();
  if (!text) return NextResponse.json({ error: "Paste some content first" }, { status: 422 });

  const pages = (await getPages())
    .filter((p) => isLive(p))
    .map((p) => ({ slug: p.slug, title: tx(p.title, "en") || p.slug || "Home" }));

  try {
    const links = await internalLinkIdeas(text, pages);
    return NextResponse.json({ links });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Failed" }, { status: 500 });
  }
}
