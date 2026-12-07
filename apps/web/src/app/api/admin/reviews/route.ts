import { NextResponse } from "next/server";
import { getRole, hasAdminTab } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { deleteReview, getReviews, reviewSummary, setReviewStatus } from "@/lib/reviews-store";
import { getBooking, reviewToken } from "@/lib/booking-store";

export const dynamic = "force-dynamic";

/** 4.0 customer reviews (Appointments › Reviews): list, approve or hide, delete. The words are the customer's.
 *  ?link=<booking id> gives the private review link of a completed visit (to send it by hand, without email). */
export async function GET(req: Request) {
  if (!(await hasAdminTab("booking"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const linkFor = new URL(req.url).searchParams.get("link");
  if (linkFor !== null) {
    const b = /^[\w-]{1,120}$/.test(linkFor) ? await getBooking(linkFor) : null;
    if (!b || b.status !== "completed") return NextResponse.json({ error: "Only a completed appointment can be reviewed" }, { status: 404 });
    const origin = (process.env.SITE_URL?.replace(/\/$/, "") || new URL(req.url).origin);
    return NextResponse.json({ url: `${origin}/${b.locale ?? "en"}/review/${b.id}?t=${reviewToken(b.id)}` });
  }
  // 4.1: one status at a time, newest first, cut to `limit`; the counts are over every review.
  const p = new URL(req.url).searchParams;
  const status = ["pending", "approved", "hidden"].includes(p.get("status") ?? "") ? p.get("status") : null;
  const limit = Math.min(1000, Math.max(1, Number(p.get("limit")) || 200));
  const [all, summary] = await Promise.all([getReviews(), reviewSummary()]);
  const match = status ? all.filter((r) => r.status === status) : all;
  const counts = { pending: 0, approved: 0, hidden: 0 } as Record<string, number>;
  for (const r of all) counts[r.status] = (counts[r.status] ?? 0) + 1;
  return NextResponse.json({ reviews: match.slice(0, limit), total: match.length, counts, summary });
}

export async function PATCH(req: Request) {
  if (!(await hasAdminTab("booking"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { id?: string; status?: string };
  if (!["approved", "hidden", "pending"].includes(String(body.status))) return NextResponse.json({ error: "Bad status" }, { status: 400 });
  const ok = await setReviewStatus(String(body.id ?? ""), body.status as "approved" | "hidden" | "pending");
  if (ok) await logAudit({ action: "review_status", role: await getRole(), detail: `${body.id}: ${body.status}` });
  return NextResponse.json({ ok }, { status: ok ? 200 : 404 });
}

export async function DELETE(req: Request) {
  if (!(await hasAdminTab("booking"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const id = new URL(req.url).searchParams.get("id") ?? "";
  const ok = await deleteReview(id);
  if (ok) await logAudit({ action: "review_delete", role: await getRole(), detail: id });
  return NextResponse.json({ ok }, { status: ok ? 200 : 404 });
}
