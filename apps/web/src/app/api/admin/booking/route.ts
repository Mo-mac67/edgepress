import { NextResponse } from "next/server";
import { getRole, hasAdminTab } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { cancelBooking, updateBookingStatus, getBookingConfig, getBookings, saveBookingConfig, hasBookingsBefore } from "@/lib/booking-store";

/** Settings and appointments. 4.1: from `from` (default: 60 days ago) onward, so years of history are not sent
 *  every time; `older` says whether there are earlier ones (the admin loads them on request). */
export async function GET(request: Request) {
  if (!(await hasAdminTab("booking"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const asked = new URL(request.url).searchParams.get("from") ?? "";
  const from = /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : asked === "all" ? "" : new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10);
  const [config, bookings, older] = await Promise.all([getBookingConfig(), getBookings(from ? { from } : {}), from ? hasBookingsBefore(from) : Promise.resolve(false)]);
  return NextResponse.json({ config, bookings, from: from || null, older });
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
