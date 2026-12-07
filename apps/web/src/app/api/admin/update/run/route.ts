import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import {
  UpdateError, abortUpdate, applyMigrations, assetsSession, forwardAssetUpload, forwardVersionUpload, fullDeploy,
  oneClickAvailability, packageResponse, planUpdate, publicRun, readRun, restoreDatabase, rollbackUpdate, trialDeploy, updateHistory,
} from "@/lib/one-click-update";

export const dynamic = "force-dynamic";

/**
 * 4.0 one-click update (owner only). The Cloudflare token comes with each request (header X-EP-CF-Token) and is
 * never stored or logged. GET: availability, the current run and the last ones; ?step=package streams the release
 * package. POST ?step=plan|assets-session|asset-upload|migrate|version|trial|deploy|abort|rollback|restore-db (see
 * lib/one-click-update.ts for what each step does).
 */
export async function GET(req: Request) {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Owner only" }, { status: 403 });
  const step = new URL(req.url).searchParams.get("step");
  try {
    if (step === "package") return await packageResponse();
    const [run, history] = await Promise.all([readRun(), updateHistory()]);
    return NextResponse.json({ ...oneClickAvailability(), run: publicRun(run), history }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return fail(e);
  }
}

function fail(e: unknown) {
  const status = e instanceof UpdateError ? e.status : 500;
  return NextResponse.json({ error: e instanceof Error ? e.message : "The update step failed." }, { status });
}

export async function POST(req: Request) {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Owner only" }, { status: 403 });
  const step = new URL(req.url).searchParams.get("step") ?? "";
  const token = (req.headers.get("x-ep-cf-token") ?? "").trim();
  const needsToken = !["asset-upload", "migrate"].includes(step);
  if (needsToken && !/^[\w-]{20,200}$/.test(token)) return NextResponse.json({ error: "Paste a Cloudflare API token." }, { status: 400 });
  try {
    switch (step) {
      case "plan": {
        const run = await planUpdate(token);
        await logAudit({ action: "update_started", role: "super", detail: `${run.from} → ${run.to}` });
        return NextResponse.json({ run: publicRun(run) });
      }
      case "assets-session": return NextResponse.json(await assetsSession(token));
      case "asset-upload": return await forwardAssetUpload(req);
      case "migrate": return NextResponse.json({ applied: await applyMigrations() });
      case "version": return NextResponse.json(await forwardVersionUpload(token, req));
      case "trial": return NextResponse.json({ run: publicRun(await trialDeploy(token)) });
      case "deploy": {
        const run = await fullDeploy(token);
        await logAudit({ action: "update_done", role: "super", detail: `${run.from} → ${run.to} (version ${run.newVersionId?.slice(0, 8)})` });
        return NextResponse.json({ run: publicRun(run) });
      }
      case "abort": {
        const body = (await req.json().catch(() => ({}))) as { reason?: string };
        const run = await abortUpdate(token, String(body.reason ?? "stopped"));
        await logAudit({ action: "update_aborted", role: "super", detail: `${run.from} → ${run.to}: ${String(body.reason ?? "").slice(0, 200)}` });
        return NextResponse.json({ run: publicRun(run) });
      }
      case "rollback": {
        const run = await rollbackUpdate(token);
        await logAudit({ action: "update_rolled_back", role: "super", detail: `${run.to} → ${run.from}` });
        return NextResponse.json({ run: publicRun(run) });
      }
      case "restore-db": {
        const body = (await req.json().catch(() => ({}))) as { runId?: string };
        const run = await restoreDatabase(token, String(body.runId ?? ""));
        await logAudit({ action: "update_db_restored", role: "super", detail: `${run.to} → ${run.from}: database put back to ${run.startedAt}` });
        return NextResponse.json({ run: publicRun(run) });
      }
    }
    return NextResponse.json({ error: "Unknown step" }, { status: 400 });
  } catch (e) {
    return fail(e);
  }
}
