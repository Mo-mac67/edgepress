import { bearer,safeEqual } from "@/lib/security";
import { runWebhookQueue } from "@/lib/webhooks";
export async function GET(request:Request){const secret=process.env.CRON_SECRET;if(!secret||!safeEqual(bearer(request),secret))return Response.json({error:"Unauthorized"},{status:401});return Response.json({ok:true,delivered:await runWebhookQueue()});}
