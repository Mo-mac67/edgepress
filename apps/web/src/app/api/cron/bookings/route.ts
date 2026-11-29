import { bearer,safeEqual } from "@/lib/security";
import { runBookingMail } from "@/lib/booking-mail";
export async function POST(request:Request) {
 const secret=process.env.CRON_SECRET;
 if (!secret || !safeEqual(bearer(request),secret)) return Response.json({error:"Unauthorized"},{status:401});
 return Response.json({ok:true,sent:await runBookingMail()});
}
