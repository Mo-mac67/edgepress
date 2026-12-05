import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { aiComplete, extractJson } from "@/lib/ai/engine";
import { getActiveLocales, getPages } from "@/lib/cms-store";
import { isLocale } from "@/i18n/config";

/** English name of a language code ("fa" → "Persian"), for the model's instructions. */
function languageName(code: string): string {
  try { return new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code; } catch { return code; }
}

/**
 * Admin Copilot — answers questions about the site and proposes concrete
 * actions the admin confirms in the UI (it never executes writes itself).
 */
export async function POST(request: Request) {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const message = String(body.message ?? "").slice(0, 2000).trim();
  // 3.8: every site language (Persian included), not only English and French.
  const locale = typeof body.locale === "string" && isLocale(body.locale) ? body.locale : "en";
  if (!message) return NextResponse.json({ error: "Empty message" }, { status: 422 });

  const [pages, locales] = await Promise.all([getPages(), getActiveLocales()]);
  const pageList = pages.filter((p) => !p.trashed).map((p) => `- "${p.title[locale] || p.title.en || p.slug || "home"}" (slug: "${p.slug}", ${p.status})`).join("\n");
  const history = Array.isArray(body.history) ? body.history.slice(-6) : [];
  const convo = history.map((h: { role: string; content: string }) => `${h.role === "user" ? "User" : "Assistant"}: ${h.content}`).join("\n");

  const system = `You are the EdgePress site assistant inside the admin panel. Help the site owner manage their website.
Current pages:
${pageList || "(none yet)"}

You can PROPOSE one action for the user to confirm. Return ONLY JSON:
{"reply":"a short helpful message","action":null | {"type":"create_page","title":"...","prompt":"what the page should contain"} | {"type":"translate_page","slug":"existing page slug","to":"${locales.join("|")}"} | {"type":"build_site","description":"business description"}}
Rules:
- Only propose an action when the user clearly asks to create/translate/build something. Otherwise action is null and you just answer.
- Never claim you already did something — the user must confirm the action.
- Keep replies concise. Write the reply in the language of the user's message; if unclear, in ${languageName(locale)}.`;

  try {
    const { text } = await aiComplete("copilot", { system, prompt: convo ? `${convo}\nUser: ${message}` : message, json: true, maxTokens: 700 });
    let parsed: { reply?: string; action?: unknown };
    try {
      parsed = extractJson(text);
    } catch {
      parsed = { reply: text.trim(), action: null };
    }
    const action = parsed.action as { type?: string; to?: string } | null | undefined;
    // A translation to a language the site does not have would fail later: dropped here.
    const safeAction = action && action.type === "translate_page" && !locales.includes(String(action.to)) ? null : action ?? null;
    return NextResponse.json({ reply: parsed.reply || "…", action: safeAction });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Copilot failed" }, { status: 502 });
  }
}
