import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { checkForUpdate } from "@/lib/update-check";

/** Daily-cached update check against the upstream repo's latest release. */
export async function GET() {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  // EDGEPRESS_SOURCE_REPO is recorded by the Deploy-to-Cloudflare build: that site updates itself from its own
  // GitHub repository (scheduled workflow). Sites installed with the toolkit update with the toolkit.
  const source = process.env.EDGEPRESS_SOURCE_REPO?.trim().replace(/\.git$/, "").replace(/^git@github\.com:/, "https://github.com/") || null;
  return NextResponse.json({ ...(await checkForUpdate()), source: source && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(source) ? source : null });
}
