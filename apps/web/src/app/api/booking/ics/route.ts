import { bookingIcs, getBooking, isValidBookingToken } from "@/lib/booking-store";
import { getSettings } from "@/lib/cms-store";

export const dynamic = "force-dynamic";

/** 3.8: "Add to calendar" for a customer's appointment (the same private link as the manage page). */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const id = q.get("id") ?? "";
  if (!isValidBookingToken(id, q.get("t"))) return new Response("Not found", { status: 404 });
  const b = await getBooking(id);
  if (!b) return new Response("Not found", { status: 404 });
  const site = (await getSettings()).brandName || "EdgePress";
  return new Response(bookingIcs(b, { siteName: site }), {
    headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": `attachment; filename="appointment.ics"`, "Cache-Control": "no-store" },
  });
}
