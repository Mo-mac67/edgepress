import { NextResponse } from "next/server";
import { readJsonDoc } from "@/lib/storage";
import { listMediaKeys } from "@/lib/media-r2";
import { APP_VERSION } from "@/lib/update-check";

export const dynamic = "force-dynamic";

/** Public liveness probe for uptime monitors and the installer: version, and whether the database and media
 *  storage both answer. Read-only, no data returned. */
export async function GET() {
  let storage: "ok" | "error" = "ok";
  let media: "ok" | "error" = "ok";
  await Promise.all([
    readJsonDoc("cms-settings.json", null).catch(() => { storage = "error"; }),
    listMediaKeys("health/").catch(() => { media = "error"; }),
  ]);
  const ok = storage === "ok" && media === "ok";
  // 4.0: the Cloudflare version answering (version_metadata binding), so an update can check it reached the new one.
  let versionId: string | undefined;
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    versionId = ((getCloudflareContext().env as Record<string, unknown>).CF_VERSION_METADATA as { id?: string } | undefined)?.id;
  } catch { /* not on Workers */ }
  return NextResponse.json(
    { ok, version: APP_VERSION, ...(versionId ? { versionId } : {}), storage, media, time: new Date().toISOString() },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
