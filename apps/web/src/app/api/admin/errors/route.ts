import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { clearErrors, getErrors, recordError } from "@/lib/error-log";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { readBoundedBody } from "@/lib/request-body";

/**
 * 4.0 error log. GET (owner): the newest errors. DELETE (owner): clear them. POST (anyone signed in to the admin):
 * an error in the admin's browser ({ message, stack, path }), rate limited; returns its reference.
 */
export async function GET() {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ errors: await getErrors() });
}

export async function DELETE() {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const n = await clearErrors();
  await logAudit({ action: "errors_clear", role: "super", detail: `${n}` });
  return NextResponse.json({ ok: true, cleared: n });
}

export async function POST(request: Request) {
  if (!(await getRole())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!rateLimit(`errors:${clientIp(request)}`, 20, 10 * 60_000)) return NextResponse.json({ error: "Too many reports" }, { status: 429 });
  let body: { message?: unknown; stack?: unknown; path?: unknown };
  try { body = JSON.parse(new TextDecoder().decode(await readBoundedBody(request, 16_384))); } catch { return NextResponse.json({ error: "Invalid report" }, { status: 400 }); }
  const ref = await recordError({ kind: "browser", message: body?.message, stack: body?.stack, path: body?.path });
  return NextResponse.json({ ref });
}
