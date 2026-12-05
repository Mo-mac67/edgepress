import { NextResponse } from "next/server";
import { aiComplete, extractJson } from "@/lib/ai/engine";
import { getJob, getLogs } from "@/lib/clone-store";
import { getPages } from "@/lib/cms-store";
import { isLocale } from "@/i18n/config";
import { ownerJson } from "../guard";

export const dynamic = "force-dynamic";

const ACTIONS = ["restyle", "edit_text", "convert_section", "remove_block", "undo"] as const;
type Action = { type: (typeof ACTIONS)[number]; [k: string]: unknown };

function languageName(code: string): string {
  try { return new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code; } catch { return code; }
}
const outline = (value: unknown): string => {
  const strings: string[] = [];
  const walk = (v: unknown) => { if (typeof v === "string") { if (v.trim() && !/^(\/api\/media\/|https?:)/.test(v)) strings.push(v.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()); } else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === "object") Object.values(v).forEach(walk); };
  walk(value);
  return strings.join(" | ").slice(0, 160);
};

/**
 * AI Studio assistant (3.8). It sees the selected job (what was cloned, how each page was rebuilt, the log) and
 * the selected page, answers questions, and proposes changes as actions. It never changes anything itself: the
 * owner confirms each action in the Studio, which applies it to drafts and working copies only (never the live
 * site) and keeps an undo step.
 */
export async function POST(request: Request) {
  const r = await ownerJson<{ message?: string; history?: { role: string; content: string }[]; jobId?: string; pageId?: string; locale?: string }>(request, 64 * 1024);
  if ("error" in r) return r.error;
  const message = String(r.body.message ?? "").trim().slice(0, 2000);
  if (!message) return NextResponse.json({ error: "Empty message" }, { status: 422 });
  const locale = typeof r.body.locale === "string" && isLocale(r.body.locale) ? r.body.locale : "en";
  const job = r.body.jobId ? await getJob(r.body.jobId) : null;
  const logs = job ? (await getLogs(job.id)).slice(-25) : [];
  const page = r.body.pageId ? (await getPages()).find((p) => p.id === r.body.pageId) : undefined;
  const blocks = page ? (page.staged?.blocks ?? page.blocks) : [];
  const context = [
    job ? `Selected job: ${job.title} from ${job.source}, status ${job.status}. Pages created: ${(job.results?.pages ?? []).map((p) => `"${p.title}" (id ${p.id}, /${p.slug}${p.home ? ", home" : ""}, ${p.native ?? 0} native blocks, ${p.exact ?? 0} exact sections)`).join("; ") || "none yet"}. Notes: ${(job.notes ?? []).join(" ") || "none"}.\nRecent log:\n${logs.map((l) => `[${l.level}] ${l.message}`).join("\n")}` : "No job selected.",
    page ? `Selected page "${page.title[locale] || page.title.en || page.slug}" (id ${page.id}), blocks in order:\n${blocks.map((b, i) => `${i + 1}. id ${b.id} type ${b.type}: ${outline(b.data)}`).join("\n")}` : "No page selected.",
  ].join("\n\n");
  const system = `You are the AI Studio assistant of EdgePress, a website builder. The owner cloned a website into EdgePress and is reviewing the result. Help them understand and improve it.
${context}

You may PROPOSE actions; the owner confirms each one. Return ONLY JSON:
{"reply":"short helpful answer","actions":[ ... ]}
Actions (zero or more):
- {"type":"restyle","colors":{"brand":"#rrggbb","accent":"#rrggbb","bg":"#rrggbb","ink":"#rrggbb"},"radius":"sharp|soft|round","fontPair":"modern|elegant|bold|minimal|editorial"} (any subset; changes the design draft)
- {"type":"edit_text","pageId":"…","blockId":"…","field":"title" or "items.0.title" etc.,"value":"new text"}
- {"type":"convert_section","pageId":"…","blockId":"…"} (turns an exact "section" block into editable text)
- {"type":"remove_block","pageId":"…","blockId":"…"}
- {"type":"undo"} (reverts the last confirmed action)
Rules: use only ids listed above; never invent page content beyond what the owner asks; never claim you already changed something. Write the reply in the language of the owner's message; if unclear, in ${languageName(locale)}.`;
  const history = (r.body.history ?? []).slice(-8).map((h) => `${h.role === "user" ? "Owner" : "Assistant"}: ${String(h.content).slice(0, 1500)}`).join("\n");
  try {
    const { text } = await aiComplete("copilot", { system, prompt: history ? `${history}\nOwner: ${message}` : message, json: true, maxTokens: 900 });
    let parsed: { reply?: string; actions?: unknown };
    try { parsed = extractJson(text); } catch { parsed = { reply: text.trim(), actions: [] }; }
    const ids = new Set(blocks.map((b) => b.id));
    const actions = (Array.isArray(parsed.actions) ? parsed.actions : []).filter((a): a is Action => !!a && typeof a === "object" && ACTIONS.includes((a as Action).type))
      .filter((a) => a.type === "restyle" || a.type === "undo" || (page && a.pageId === page.id && ids.has(String(a.blockId))))
      .slice(0, 5);
    return NextResponse.json({ reply: String(parsed.reply ?? "").slice(0, 4000) || "…", actions });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "The assistant is not available" }, { status: 502 });
  }
}
