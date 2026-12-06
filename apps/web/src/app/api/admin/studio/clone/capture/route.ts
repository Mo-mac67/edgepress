import { NextResponse } from "next/server";
import { getJob, getStudioSettings } from "@/lib/clone-store";
import { safeFetch } from "@/lib/safe-fetch";
import { CAPTURE_SCRIPT } from "@/lib/clone/capture-script.generated";
import { parseRobots, robotsAllows } from "@/lib/clone/robots.mjs";
import { ownerJson } from "../../guard";

export const dynamic = "force-dynamic";

/**
 * Cloud capture of one page with Cloudflare Browser Run (3.8), for owners who do not run the clone command.
 * Uses the owner's own account and token (AI Studio › Settings). The response is passed through as it arrives,
 * never parsed here (the free plan allows 10 ms of CPU per request); the Studio reads it in the browser.
 * Browser time counts toward the owner's Browser Run allowance (free plan: 10 minutes a day).
 */
export async function POST(request: Request) {
  const r = await ownerJson<{ jobId?: string; url?: string; width?: number; robots?: boolean }>(request, 8 * 1024);
  if ("error" in r) return r.error;
  const job = r.body.jobId ? await getJob(r.body.jobId) : null;
  if (!job) return NextResponse.json({ error: "No such job" }, { status: 404 });
  const { browserRun } = await getStudioSettings();
  if (!browserRun?.accountId || !browserRun.token) return NextResponse.json({ error: "Cloud capture is not set up: add your Cloudflare account ID and a Browser Run token in AI Studio › Settings", setup: true }, { status: 412 });
  let url: URL;
  try { url = new URL(String(r.body.url ?? "")); } catch { return NextResponse.json({ error: "Invalid address" }, { status: 400 }); }
  if (!/^https?:$/.test(url.protocol)) return NextResponse.json({ error: "Only web addresses" }, { status: 400 });
  if (!(job.approvedHosts ?? []).includes(url.hostname.toLowerCase())) return NextResponse.json({ error: `${url.hostname} is not approved for this job`, needsApproval: url.hostname }, { status: 403 });
  // robots.txt is respected, as by the clone command.
  if (r.body.robots !== false) {
    try {
      const res = await safeFetch(`https://${url.hostname}/robots.txt`, {}, job.approvedHosts);
      if (res.ok && !robotsAllows(parseRobots(await res.text()).rules, url.pathname + url.search)) return NextResponse.json({ error: "robots.txt asks robots not to read this page", robots: true }, { status: 451 });
    } catch { /* no robots.txt */ }
  }
  const width = r.body.width === 390 ? 390 : 1440;
  const upstream = await fetch(`https://api.cloudflare.com/client/v4/accounts/${browserRun.accountId}/browser-run/snapshot`, {
    method: "POST",
    headers: { Authorization: `Bearer ${browserRun.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      url: url.href,
      addScriptTag: [{ content: CAPTURE_SCRIPT }],
      viewport: { width, height: width === 390 ? 844 : 900, deviceScaleFactor: 1 },
      screenshotOptions: { fullPage: true, type: "jpeg", quality: 70 },
      gotoOptions: { waitUntil: "networkidle2", timeout: 45000 },
    }),
  }).catch(() => null);
  if (!upstream) return NextResponse.json({ error: "Cloudflare could not be reached" }, { status: 502 });
  return new Response(upstream.body, { status: upstream.status, headers: { "Content-Type": upstream.headers.get("content-type") ?? "application/json", "Cache-Control": "no-store", "X-Browser-Ms-Used": upstream.headers.get("x-browser-ms-used") ?? "" } });
}
