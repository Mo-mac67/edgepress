import { bearer,safeEqual } from "@/lib/security";
import { runBookingMail } from "@/lib/booking-mail";
import { expirePendingBookings } from "@/lib/booking-store";
export async function POST(request:Request) {
 const secret=process.env.CRON_SECRET;
 if (!secret || !safeEqual(bearer(request),secret)) return Response.json({error:"Unauthorized"},{status:401});
 const expired=await expirePendingBookings();
 return Response.json({ok:true,expired,sent:await runBookingMail()});
}
