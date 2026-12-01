import { NextResponse } from "next/server";
import { getRole, hasAdminTab } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { cancelBooking, updateBookingStatus, getBookingConfig, getBookings, saveBookingConfig } from "@/lib/booking-store";

export async function GET() {
  if (!(await hasAdminTab("booking"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const [config, bookings] = await Promise.all([getBookingConfig(), getBookings()]);
  return NextResponse.json({ config, bookings });
}

/** Update availability config. */
export async function POST(request: Request) {
  if (!(await hasAdminTab("booking"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  let config;
  try { config = await saveBookingConfig(body); } catch (e) { return NextResponse.json({error:e instanceof Error?e.message:"Invalid settings"},{status:422}); }
  await logAudit({ action: "booking_config", role: await getRole(), detail: config.enabled ? "enabled" : "disabled" });
  return NextResponse.json({ config });
}

/** Cancel a booking: DELETE ?id= */
export async function DELETE(request: Request) {
  if (!(await hasAdminTab("booking"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const id = new URL(request.url).searchParams.get("id") ?? "";
  const ok = await cancelBooking(id);
  if (ok) await logAudit({ action: "booking_cancel", role: await getRole(), detail: id });
  return NextResponse.json({ ok });
}

export async function PATCH(request: Request) {
 if (!await hasAdminTab("booking")) return NextResponse.json({error:"Unauthorized"},{status:403});
 const b=await request.json().catch(()=>({}));
 if (!["completed","no-show","cancelled"].includes(b.status)) return NextResponse.json({error:"Invalid status"},{status:422});
 return NextResponse.json({ok:await updateBookingStatus(String(b.id??""),b.status)});
}
