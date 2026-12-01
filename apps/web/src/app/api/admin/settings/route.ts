import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { signTrustedHtml } from "@/lib/trusted-html";
import { getSettings, saveSettings } from "@/lib/cms-store";
import type { SiteSettings } from "@/lib/cms-types";

export async function GET() {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ settings: await getSettings() });
}

export async function POST(request: Request) {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { settings?: SiteSettings } | null;
  if (!body?.settings) return NextResponse.json({ error: "Invalid" }, { status: 400 });
  const s = body.settings;
  // Saved by the owner: sign the custom code so it renders as written (anything unsigned is sanitized).
  await saveSettings({ ...s, trustedHtmlSig: {
    header: s.customHeaderHtml ? signTrustedHtml("header", s.customHeaderHtml) : undefined,
    footer: s.customFooterHtml ? signTrustedHtml("footer", s.customFooterHtml) : undefined,
  } });
  return NextResponse.json({ ok: true });
}
