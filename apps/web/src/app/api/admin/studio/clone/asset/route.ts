import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { safeFetch } from "@/lib/safe-fetch";
import { addMedia } from "@/lib/cms-store";
import { putMedia } from "@/lib/media-r2";
import { looksLikeSvg, mediaExtension, mediaType } from "@/lib/media-security";
import { sanitizeSvg } from "@/lib/safe-html";
import { getJob, updateJob } from "@/lib/clone-store";
import { ownerJson } from "../../guard";

export const dynamic = "force-dynamic";

/**
 * One picture, font or video from another site, saved to Media (3.8: cloud capture, and pictures a ZIP template
 * links to on other sites). Only from hosts the owner approved for this job; the same rules as an upload apply
 * (type read from the bytes, SVG cleaned). Returns the new address.
 */
export async function POST(request: Request) {
  const r = await ownerJson<{ jobId?: string; url?: string; folder?: string }>(request, 8 * 1024);
  if ("error" in r) return r.error;
  const job = r.body.jobId ? await getJob(r.body.jobId) : null;
  if (!job) return NextResponse.json({ error: "No such job" }, { status: 404 });
  let url: URL;
  try { url = new URL(String(r.body.url ?? "")); } catch { return NextResponse.json({ error: "Invalid address" }, { status: 400 }); }
  if (url.protocol === "http:") url.protocol = "https:";
  const host = url.hostname.toLowerCase();
  if (!(job.approvedHosts ?? []).includes(host)) return NextResponse.json({ error: `${host} is not approved for this job`, needsApproval: host }, { status: 403 });
  let bytes: Uint8Array;
  try {
    const res = await safeFetch(url.href, { headers: { Accept: "image/*,font/*,video/*,*/*;q=0.5" } }, job.approvedHosts);
    if (!res.ok) return NextResponse.json({ error: `HTTP ${res.status}` }, { status: 502 });
    bytes = new Uint8Array(await res.arrayBuffer());
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Could not download" }, { status: 502 });
  }
  if (bytes.byteLength <= 2 * 1024 * 1024 && looksLikeSvg(bytes)) {
    const clean = sanitizeSvg(new TextDecoder().decode(bytes));
    if (!clean) return NextResponse.json({ error: "SVG without a drawing that can be kept" }, { status: 415 });
    bytes = new TextEncoder().encode(clean);
  }
  const type = mediaType(bytes);
  if (!type || type === "application/pdf" || type.startsWith("audio/")) return NextResponse.json({ error: "Not a picture, font or video" }, { status: 415 });
  const max = type.startsWith("video/") ? 25 * 1024 * 1024 : 8 * 1024 * 1024;
  if (bytes.byteLength > max) return NextResponse.json({ error: "File too large" }, { status: 413 });
  const key = `${createHash("sha256").update(bytes).digest("hex").slice(0, 24)}.${mediaExtension(type)}`;
  await putMedia(key, bytes, type);
  const kind = type.startsWith("video/") ? "video" : type.startsWith("font/") ? "font" : "image";
  await addMedia({ id: key.slice(0, 12), key, url: `/api/media/${key}`, filename: decodeURIComponent(url.pathname.split("/").pop() || key).slice(0, 120), size: bytes.byteLength, kind, folder: String(r.body.folder ?? "Clone").slice(0, 60), uploadedAt: new Date().toISOString() } as never);
  await updateJob(job.id, { results: { media: (job.results?.media ?? 0) + 1 } });
  return NextResponse.json({ url: `/api/media/${key}` }, { status: 201 });
}
