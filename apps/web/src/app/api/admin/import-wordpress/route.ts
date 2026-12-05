import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { inspectWxr, mediaHosts, REPORT_KEY, type ReportLine } from "@/lib/wp-import";
import { cancelWpJob, getWpJob, jobProgress, resolveWpJob, runWpJobStep, startWpJob, type WpJob } from "@/lib/wp-job";
import { readJsonDoc } from "@/lib/storage";
import { csvTextCell } from "@/lib/csv";

export const dynamic = "force-dynamic";

/** Importing rewrites the site's content, so owner-only. */
async function ownerOnly() {
  return (await getRole()) === "super";
}

/** WordPress exports of a big site get large; refuse politely rather than OOM. */
const MAX_BYTES = 20 * 1024 * 1024;

/** The job as the admin sees it (the media list and URL map stay on the server). */
function view(job: WpJob | null) {
  if (!job) return { job: null };
  const { media, urlMap: _urlMap, lease, chunkStarts: _chunks, ...rest } = job;
  void _urlMap; void _chunks;
  return { job: { ...rest, running: !!lease && lease.until > Date.now(), media: { total: media.total, done: media.done.length, failed: media.failed }, progress: jobProgress(job) } };
}

/**
 * Import a WordPress export (Tools → Export → All content).
 *
 * Multipart (with the file):
 *   action "inspect" — parse only, report what would happen. Nothing is written.
 *   action "start"   — upload once: the export is parsed and stored as batches, and a job starts.
 * JSON:
 *   { action: "step" }    — run the next step (the admin calls this in a loop; the scheduler also does,
 *                           every 15 minutes, so a closed tab does not stop the import)
 *   { action: "resolve", replace } — slugs that already existed: replace them, or keep the site's own
 *   { action: "cancel" }
 * GET ?job=1 — the current job. GET — the migration report as CSV.
 */
export async function POST(request: Request) {
  if (!(await ownerOnly())) return NextResponse.json({ error: "Owner only" }, { status: 403 });

  if ((request.headers.get("content-type") ?? "").includes("application/json")) {
    const body = (await request.json().catch(() => ({}))) as { action?: string; replace?: boolean };
    if (body.action === "step") return NextResponse.json(view(await runWpJobStep()));
    if (body.action === "resolve") {
      const job = await resolveWpJob(body.replace === true);
      await logAudit({ action: "wp_import_resolve", role: "super", detail: body.replace === true ? "replace existing" : "keep existing" });
      return NextResponse.json(view(job));
    }
    if (body.action === "cancel") {
      const job = await cancelWpJob();
      await logAudit({ action: "wp_import_cancel", role: "super", detail: job?.id ?? "" });
      return NextResponse.json(view(job));
    }
    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  }

  const form = await request.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "Send the export as multipart form data" }, { status: 400 });

  const file = form.get("file");
  const action = String(form.get("action") ?? "inspect");
  if (!(file instanceof File)) return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
  if (file.size > MAX_BYTES) {
    return NextResponse.json(
      { error: `That export is ${(file.size / 1048576).toFixed(1)} MB; the limit is 20 MB. Export in parts (Tools → Export → Posts, then Pages).` },
      { status: 413 },
    );
  }

  const xml = await file.text();
  if (!/<rss[\s>]/i.test(xml) || !/wordpress\.org\/export/i.test(xml)) {
    return NextResponse.json(
      { error: "That doesn't look like a WordPress export. Use Tools → Export in WP-Admin and upload the .xml file." },
      { status: 422 },
    );
  }

  if (action === "inspect") {
    const plan = inspectWxr(xml);
    return NextResponse.json({
      siteUrl: plan.siteUrl,
      pages: plan.pages.length,
      posts: plan.posts.length,
      custom: Object.fromEntries(Object.entries(plan.custom).map(([t, items]) => [t, items.length])),
      attachments: plan.attachments.length,
      mediaHosts: mediaHosts(plan.attachments.map((a) => ({ url: a.attachmentUrl ?? "" }))),
      redirects: plan.redirects.length,
      notImported: plan.skipped,
    });
  }

  if (action === "start") {
    const current = await getWpJob();
    if (current?.lease && current.lease.until > Date.now() && current.stage !== "done" && current.stage !== "failed") {
      return NextResponse.json({ error: "An import is running. Wait for it to finish or stop it first." }, { status: 409 });
    }
    // Opt-in only: by default existing slugs are kept and the owner decides after seeing which ones clashed.
    const replace = String(form.get("replace") ?? "") === "1";
    // Drafts by default: the owner reviews before anything goes live, unless they ask to keep WordPress's state.
    const publish = String(form.get("publish") ?? "") === "1";
    const job = await startWpJob(xml, { replace, publish });
    await logAudit({ action: "wp_import_start", role: "super", detail: `${job.total} items, ${job.media.total} files${replace ? ", replace" : ""}${publish ? ", publish" : ""}` });
    return NextResponse.json({ ok: true, ...view(job) });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}

/** ?job=1: the current import job. Otherwise the migration report (every item not imported or changed on the way) as CSV. */
export async function GET(request: Request) {
  if (!(await ownerOnly())) return NextResponse.json({ error: "Owner only" }, { status: 403 });
  if (new URL(request.url).searchParams.get("job") === "1") return NextResponse.json(view(await getWpJob()));
  const lines = await readJsonDoc<ReportLine[]>(REPORT_KEY, []);
  const csv = ["type,title,link,reason", ...lines.map((l) => [l.type, l.title, l.link, l.reason].map(csvTextCell).join(","))].join("\r\n");
  return new NextResponse(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="wordpress-import-report.csv"' } });
}
