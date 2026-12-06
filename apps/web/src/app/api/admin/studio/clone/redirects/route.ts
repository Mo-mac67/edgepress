import { NextResponse } from "next/server";
import { getRedirects, saveRedirects } from "@/lib/redirects-store";
import { getJob, updateJob } from "@/lib/clone-store";
import { ownerJson } from "../../guard";

export const dynamic = "force-dynamic";

/** Old addresses of the cloned site lead to the new pages (301). Existing rules are never replaced. */
export async function POST(request: Request) {
  const r = await ownerJson<{ jobId?: string; redirects?: { from?: string; to?: string }[] }>(request, 256 * 1024);
  if ("error" in r) return r.error;
  if (!r.body.jobId || !(await getJob(r.body.jobId))) return NextResponse.json({ error: "No such job" }, { status: 404 });
  const existing = new Set((await getRedirects()).map((x) => x.from));
  const rules = (r.body.redirects ?? []).slice(0, 500)
    .map((x) => ({ from: String(x.from ?? ""), to: String(x.to ?? ""), code: 301 }))
    .filter((x) => /^\/[\w./%-]{1,300}$/.test(x.from) && /^\/[\w./%#-]{0,300}$/.test(x.to) && !existing.has(x.from) && x.from !== x.to);
  const res = rules.length ? await saveRedirects(rules) : { created: 0, skipped: 0 };
  await updateJob(r.body.jobId, { results: { redirects: res.created } });
  return NextResponse.json(res);
}
