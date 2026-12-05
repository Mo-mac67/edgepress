import { NextResponse } from "next/server";
import { addLog, createJob, deleteJob, getJob, getJobs, getLogs, updateJob, type StudioJob } from "@/lib/clone-store";
import { logAudit } from "@/lib/audit-store";
import { isOwner, ownerJson } from "../guard";

export const dynamic = "force-dynamic";

/** GET: all jobs, or one with its log (?id=). */
export async function GET(request: Request) {
  if (!(await isOwner())) return NextResponse.json({ error: "Owner only" }, { status: 403 });
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return NextResponse.json({ jobs: await getJobs() });
  const job = await getJob(id);
  if (!job) return NextResponse.json({ error: "No such job" }, { status: 404 });
  return NextResponse.json({ job, logs: await getLogs(id) });
}

/**
 * POST { action: "create", kind, title, source, mode?, locale? } | { action: "update", id, patch } |
 *      { action: "log", id, entries: [{ level, message, data? }] } | { action: "delete", id }
 */
export async function POST(request: Request) {
  const r = await ownerJson<{ action?: string; id?: string; kind?: string; title?: string; source?: string; mode?: string; locale?: string; patch?: Partial<StudioJob>; entries?: { level: "info" | "warn" | "error"; message: string; data?: unknown }[] }>(request);
  if ("error" in r) return r.error;
  const b = r.body;
  const str = (v: unknown, n: number) => String(v ?? "").slice(0, n);
  switch (b.action) {
    case "create": {
      const job = await createJob({ kind: b.kind === "template" ? "template" : "clone", title: str(b.title, 120) || "Site clone", source: str(b.source, 300), mode: str(b.mode, 20) || undefined, locale: str(b.locale, 10) || undefined }, r.by);
      await logAudit({ action: "studio_job", role: "super", detail: `${job.kind}: ${job.source}`.slice(0, 120) });
      return NextResponse.json({ job });
    }
    case "update": {
      if (!b.id || !b.patch) return NextResponse.json({ error: "Missing job" }, { status: 400 });
      // Only what the Studio reports: status, results, notes, usage and host approvals.
      const p = b.patch;
      const patch: Partial<StudioJob> = {};
      if (p.status && ["planned", "applying", "done", "failed", "stopped"].includes(p.status)) patch.status = p.status;
      if (p.results && typeof p.results === "object") patch.results = p.results;
      if (Array.isArray(p.notes)) patch.notes = p.notes.map((n) => str(n, 400)).slice(0, 50);
      if (p.usage && typeof p.usage === "object") patch.usage = { aiCalls: Number(p.usage.aiCalls) || 0, browserSeconds: Number(p.usage.browserSeconds) || 0 };
      if (Array.isArray(p.approvedHosts)) patch.approvedHosts = p.approvedHosts.map((h) => str(h, 200).toLowerCase()).filter((h) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(h)).slice(0, 20);
      const job = await updateJob(b.id, patch);
      return job ? NextResponse.json({ job }) : NextResponse.json({ error: "No such job" }, { status: 404 });
    }
    case "log": {
      if (!b.id || !Array.isArray(b.entries)) return NextResponse.json({ error: "Missing log" }, { status: 400 });
      await addLog(b.id, b.entries);
      return NextResponse.json({ ok: true });
    }
    case "delete": {
      if (!b.id) return NextResponse.json({ error: "Missing job" }, { status: 400 });
      return NextResponse.json({ ok: await deleteJob(b.id) });
    }
    default:
      return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  }
}
