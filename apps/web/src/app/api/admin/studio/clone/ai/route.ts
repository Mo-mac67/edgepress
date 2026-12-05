import { NextResponse } from "next/server";
import { visionComplete, extractJson } from "@/lib/ai/engine";
import { mockupSystemPrompt } from "@edgepress/core/mockup";
import { getJob, updateJob } from "@/lib/clone-store";
import { ownerJson } from "../../guard";

export const dynamic = "force-dynamic";

/**
 * One unclear section rebuilt by the AI (3.8, optional): the model sees the section's screenshot and its exact
 * text, and answers with EdgePress sections. The Studio checks the answer (known blocks only, the text must be
 * the source's own) and keeps the exact section when it is not.
 */
export async function POST(request: Request) {
  const r = await ownerJson<{ jobId?: string; image?: string; texts?: string[]; locale?: string; kind?: string }>(request, 2 * 1024 * 1024);
  if ("error" in r) return r.error;
  const job = r.body.jobId ? await getJob(r.body.jobId) : null;
  if (!job) return NextResponse.json({ error: "No such job" }, { status: 404 });
  const image = String(r.body.image ?? "");
  if (!/^[A-Za-z0-9+/=]{100,}$/.test(image)) return NextResponse.json({ error: "Missing picture" }, { status: 400 });
  const texts = (r.body.texts ?? []).map((t) => String(t).slice(0, 600)).slice(0, 120);
  const locale = String(r.body.locale ?? "en").slice(0, 10);
  try {
    const { text } = await visionComplete({
      feature: "clone",
      system: `${mockupSystemPrompt()}\n\nThis is ONE section of an existing website, not a whole page. Answer with {"sections":[...]} holding one to three sections. Use ONLY the text given below, copied exactly (same words, same language, nothing added or translated). Leave image fields "".`,
      prompt: `The section's text, in order:\n${texts.map((t) => `- ${t}`).join("\n")}\nThe site's language code is "${locale}".`,
      images: [{ bytes: Uint8Array.from(atob(image), (c) => c.charCodeAt(0)), mime: "image/jpeg" }],
      json: true,
      maxTokens: 2500,
    });
    await updateJob(job.id, { usage: { aiCalls: 1 } });
    return NextResponse.json({ answer: extractJson(text) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "The AI could not read this section" }, { status: 502 });
  }
}
