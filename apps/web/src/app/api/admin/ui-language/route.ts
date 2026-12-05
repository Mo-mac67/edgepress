import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { atomicUpdate, readJsonDoc } from "@/lib/storage";
import { aiComplete, getAIConfig } from "@/lib/ai/engine";
import catalog from "@/components/admin/ui-catalog.json";

/* Admin interface translations, completed once per language by the site's own AI and stored on the site.
   Only strings from the admin catalog are ever translated. */
export const dynamic = "force-dynamic";
const NAMES: Record<string, string> = { fa: "Persian (Farsi)", ar: "Arabic", es: "Spanish", fr: "French", de: "German", pt: "Portuguese (Brazil)", tr: "Turkish", ru: "Russian", zh: "Simplified Chinese", hi: "Hindi", ja: "Japanese" };
const BATCH = 50;
const key = (lang: string) => `ui-lang-${lang}.json`;
const strings = catalog as string[];

async function state(lang: string) {
  const dict = await readJsonDoc<Record<string, string>>(key(lang), {});
  // Persian ships complete with the release: whatever the bundle leaves in English (product names, commands,
  // examples) stays English, so the Persian admin never needs AI.
  const have = (s: string) => dict[s] !== undefined || lang === "fa";
  return { dict, missing: strings.filter((s) => !have(s)) };
}

export async function GET(req: Request) {
  if (!(await getRole())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const lang = new URL(req.url).searchParams.get("lang") ?? "";
  if (!NAMES[lang]) return NextResponse.json({ error: "Unknown language" }, { status: 400 });
  const { dict, missing } = await state(lang);
  return NextResponse.json({ strings: dict, missing: missing.length, total: strings.length, ai: (await getAIConfig()).enabled }, { headers: { "Cache-Control": "no-store" } });
}

/** Translates the next batch of missing strings with the site's AI provider. */
export async function POST(req: Request) {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Only the site owner can translate the admin." }, { status: 403 });
  const body = (await req.json().catch(() => null)) as { lang?: string } | null;
  const lang = String(body?.lang ?? "");
  if (!NAMES[lang]) return NextResponse.json({ error: "Unknown language" }, { status: 400 });
  if (!(await getAIConfig()).enabled) return NextResponse.json({ error: "Turn on AI (the free Cloudflare option is enough) to translate the admin." }, { status: 409 });
  const { missing } = await state(lang);
  const ask = async (items: string[]): Promise<string[] | null> => {
    try {
      const { text } = await aiComplete("translate", {
        system: `You translate the user interface of a website admin panel (a CMS) from English to ${NAMES[lang]}. Use short, natural UI wording as in professional software. Keep placeholders like {n}, product names (EdgePress, Cloudflare, Stripe, GitHub, R2, D1, AI, SEO, API, URL), code and punctuation at the ends of strings. Fragments are parts of a sentence: translate them as fragments. Reply with ONLY a JSON array of strings, same length and order as the input.`,
        prompt: JSON.stringify(items),
        maxTokens: 4000,
      });
      const arr = JSON.parse(text.slice(text.indexOf("["), text.lastIndexOf("]") + 1));
      return Array.isArray(arr) && arr.length === items.length ? arr : null;
    } catch { return null; }
  };
  // Smaller models sometimes drop items from long lists: fall back to a short batch.
  let batch = missing.slice(0, BATCH);
  if (!batch.length) return NextResponse.json({ added: {}, missing: 0 });
  let out = await ask(batch);
  if (!out) { batch = batch.slice(0, 8); out = await ask(batch); }
  if (!out) return NextResponse.json({ error: "The AI provider did not return a usable translation. Try again later." }, { status: 502 });
  const added: Record<string, string> = {};
  const got = out;
  batch.forEach((en, i) => { const v = typeof got[i] === "string" ? got[i].trim() : ""; added[en] = v && v.length < en.length * 4 + 40 ? v : en; });
  await atomicUpdate<Record<string, string>, null>(key(lang), {}, (d) => ({ next: { ...d, ...added }, result: null }));
  return NextResponse.json({ added, missing: missing.length - batch.length });
}
