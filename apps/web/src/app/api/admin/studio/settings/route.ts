import { NextResponse } from "next/server";
import { getStudioSettings, saveStudioSettings } from "@/lib/clone-store";
import { logAudit } from "@/lib/audit-store";
import { isOwner, ownerJson } from "../guard";

export const dynamic = "force-dynamic";

/** Cloud capture settings. The token is never sent back to the browser, only whether one is saved. */
export async function GET() {
  if (!(await isOwner())) return NextResponse.json({ error: "Owner only" }, { status: 403 });
  const s = await getStudioSettings();
  return NextResponse.json({ browserRun: { accountId: s.browserRun?.accountId ?? "", token: s.browserRun?.token ? "set" : "" } });
}

export async function POST(request: Request) {
  const r = await ownerJson<{ accountId?: string; token?: string }>(request, 8 * 1024);
  if ("error" in r) return r.error;
  const cur = await getStudioSettings();
  const accountId = String(r.body.accountId ?? "").trim();
  const token = String(r.body.token ?? "").trim();
  if (accountId && !/^[0-9a-f]{32}$/i.test(accountId)) return NextResponse.json({ error: "The account ID is 32 letters and digits (Cloudflare dashboard › Account home › Account ID)" }, { status: 422 });
  if (!accountId && !token) { await saveStudioSettings({ ...cur, browserRun: undefined }); return NextResponse.json({ ok: true }); }
  const keep = token === "set" ? cur.browserRun?.token ?? "" : token;
  if (keep && !/^[\w-]{20,200}$/.test(keep)) return NextResponse.json({ error: "That does not look like a Cloudflare API token" }, { status: 422 });
  await saveStudioSettings({ ...cur, browserRun: { accountId, token: keep } });
  await logAudit({ action: "studio_settings", role: "super", detail: "cloud capture settings saved" });
  return NextResponse.json({ ok: true });
}
