import { bearer, safeEqual } from "@/lib/security";
import { runRecordMigrations } from "@/lib/records-migrate";

/** One bounded step of the record migration and index build (scheduler, every 15 minutes). */
export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !safeEqual(bearer(request), secret)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  return Response.json({ ok: true, ...(await runRecordMigrations(300)) });
}
