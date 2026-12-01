import { bearer, safeEqual } from "@/lib/security";
import { runRecordMigrations } from "@/lib/records-migrate";

/**
 * Background work, every 15 minutes: one bounded step of the record migration and index build; when that has
 * nothing to do, one step of a WordPress import the owner left running (tab closed). Never both in one run:
 * all scheduled jobs share one Worker invocation, and with it D1's per-invocation query limit.
 */
export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !safeEqual(bearer(request), secret)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const migration = await runRecordMigrations(300);
  let wpImport: string | undefined;
  if (migration.done && migration.idle) {
    const { getWpJob, jobActive, runWpJobStep } = await import("@/lib/wp-job");
    if (jobActive(await getWpJob())) wpImport = (await runWpJobStep())?.stage;
  }
  return Response.json({ ok: true, ...migration, wpImport });
}
