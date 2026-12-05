import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { signTrustedHtml } from "@/lib/trusted-html";
import { logAudit } from "@/lib/audit-store";
import { getPages, getTheme, saveTheme } from "@/lib/cms-store";
import type { ThemeSettings } from "@/lib/cms-types";

export async function GET() {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { getDesignDraft, hasDesignUndo } = await import("@/lib/design-draft");
  const [theme, draft, hasUndo, pages] = await Promise.all([getTheme(), getDesignDraft(), hasDesignUndo(), getPages()]);
  return NextResponse.json({
    theme,
    draft,
    hasUndo,
    // Pages to preview the design on (the editor canvas renders any of them).
    // 4.1: HTML pages too (with the site's header and footer the design applies to them; without, they show as they are).
    pages: pages.filter((p) => !p.trashed).map((p) => ({ id: p.id, slug: p.slug, title: `${p.title.en || p.slug || "Home"}${p.mode === "html" ? (p.hideChrome ? " · HTML, own header" : " · HTML") : ""}` })),
  });
}

/**
 * 3.7 design draft. { action: "draft", theme } keeps a draft the site does not use yet; "publish" puts the draft
 * live (the previous design is kept for "undo"); "discard" drops it; "undo" brings the previous design back;
 * "code" saves the custom code (scripts cannot be previewed safely, so it applies directly, as before).
 * Without an action, a theme is saved live (the API as it was before 3.7).
 */
async function designAction(body: { action?: string; theme?: ThemeSettings; customBodyHtml?: string }) {
  const d = await import("@/lib/design-draft");
  const role = await getRole();
  switch (body.action) {
    case "draft": {
      if (!body.theme?.colors) return NextResponse.json({ error: "Invalid" }, { status: 400 });
      const { customBodyHtml: _code, customBodyHtmlSig: _sig, ...theme } = body.theme;
      void _code; void _sig;
      return NextResponse.json({ draft: await d.saveDesignDraft({ theme: theme as ThemeSettings }, "super", "Appearance") });
    }
    case "publish": {
      const ok = await d.publishDesignDraft();
      if (ok) await logAudit({ action: "design_publish", role, detail: "" });
      return NextResponse.json({ ok, theme: await getTheme(), hasUndo: await d.hasDesignUndo() }, { status: ok ? 200 : 404 });
    }
    case "discard":
      await d.discardDesignDraft();
      return NextResponse.json({ ok: true, theme: await getTheme() });
    case "undo": {
      const { ok, kept } = await d.undoDesignPublish();
      if (ok) await logAudit({ action: "design_undo", role, detail: kept.length ? `kept: ${kept.join(", ")}` : "" });
      return NextResponse.json({ ok, kept, theme: await getTheme() }, { status: ok ? 200 : 404 });
    }
    case "code": {
      const live = await getTheme();
      const code = String(body.customBodyHtml ?? "");
      await saveTheme({ ...live, customBodyHtml: code, customBodyHtmlSig: code ? signTrustedHtml("body", code) : undefined });
      await logAudit({ action: "custom_code_save", role, detail: "" });
      return NextResponse.json({ ok: true });
    }
  }
  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}

export async function POST(request: Request) {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { theme?: ThemeSettings; action?: string; customBodyHtml?: string } | null;
  if (body?.action) return designAction(body);
  if (!body?.theme?.colors) return NextResponse.json({ error: "Invalid" }, { status: 400 });
  // 4.1: a whole theme saved at once never carries code: the site's code stays as it is (it changes only through
  // Code snippets or the "code" action), so a theme file made elsewhere cannot bring a script that runs signed.
  const t: ThemeSettings & { customBodyHtmlSig?: string } = { ...body.theme };
  delete t.customBodyHtml;
  delete t.customBodyHtmlSig;
  const live = await getTheme();
  await saveTheme({ ...t, customBodyHtml: live.customBodyHtml, customBodyHtmlSig: live.customBodyHtmlSig });
  await logAudit({ action: "theme_save", role: await getRole(), detail: body.theme.preset });
  return NextResponse.json({ ok: true });
}
