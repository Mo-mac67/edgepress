import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { aiComplete, testAIProvider } from "@/lib/ai/engine";

const PROVIDERS = ["workers-ai", "anthropic", "openai", "google"] as const;

/** Connectivity test. With { provider, key } it tests that candidate without saving it; with no body it tests
 *  the saved default provider. */
export async function POST(request: Request) {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => null) as { provider?: string; key?: string } | null;
  try {
    if (body?.provider) {
      if (!PROVIDERS.includes(body.provider as (typeof PROVIDERS)[number])) return NextResponse.json({ ok: false, error: "Unknown provider" }, { status: 400 });
      const key = typeof body.key === "string" ? body.key.trim().slice(0, 400) : undefined;
      const reply = await testAIProvider(body.provider as (typeof PROVIDERS)[number], key || undefined);
      return NextResponse.json({ ok: true, reply });
    }
    const { text } = await aiComplete("copilot", { system: "Reply with exactly: OK", prompt: "Say OK", maxTokens: 20 });
    return NextResponse.json({ ok: true, reply: text.trim().slice(0, 80) });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "AI call failed" }, { status: 502 });
  }
}
