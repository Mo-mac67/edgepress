import { NextResponse } from "next/server";
import { getRole, hasAdminTab } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { bidsForTender, getTender, setTenderStatus, type TenderStatus } from "@/lib/tenders-store";
import { currentUser } from "@/lib/user-auth";

const STATUSES: TenderStatus[] = ["pending", "open", "awarded", "closed"];

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const tender = await getTender(id);
  if (!tender) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const [user, canModerate] = await Promise.all([currentUser(), hasAdminTab("marketplace")]);
  const isOwner = user?.id === tender.ownerId;
  const canSeePrivateData = isOwner || canModerate;
  if (tender.status === "pending" && !canSeePrivateData) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // Sealed bids: full list for owner/admin; businesses see only their own bid.
  const bids = await bidsForTender(id);
  const myBid = user?.role === "business" ? (bids.find((b) => b.businessId === user.id) ?? null) : null;
  const { title, description, location, category, tags, lines, totalMin, totalMax, status, createdAt } = tender;
  const publicTender = { id, title, description, location, category, tags, lines, totalMin, totalMax, status, createdAt };

  return NextResponse.json({
    tender: canSeePrivateData ? tender : publicTender,
    bidCount: bids.length,
    bids: canSeePrivateData ? bids : undefined,
    myBid,
    isOwner,
  }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const tender = await getTender(id);
  if (!tender) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const [user, canModerate] = await Promise.all([currentUser(), hasAdminTab("marketplace")]);
  const isOwner = user?.id === tender.ownerId;
  if (tender.status === "pending" && !isOwner && !canModerate) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const { status } = await request.json().catch(() => ({}));
  if (!STATUSES.includes(status)) return NextResponse.json({ error: "Bad status" }, { status: 400 });
  // Admin can set any status; the owner may only award or close their project.
  const allowed = canModerate || (isOwner && (status === "awarded" || status === "closed"));
  if (!allowed) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  if (!await setTenderStatus(id, status)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  await logAudit({ action: `tender_${status}`, role: canModerate ? await getRole() : null, detail: tender.title });
  return NextResponse.json({ ok: true });
}
