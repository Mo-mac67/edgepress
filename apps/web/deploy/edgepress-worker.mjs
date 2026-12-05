// Worker entry for release bundles: the OpenNext app plus scheduled jobs, so no separate scheduler Worker
// is needed. Jobs call the app's own routes in-process (no network hop) with the site's secrets.
import app from "./.open-next/worker.js";
import { withEdge } from "./edge.mjs";
export * from "./.open-next/worker.js";

const DAILY = "17 3 * * *";

async function run(env, ctx, path, method, secret) {
  if (!secret) return; // job not configured on this site
  const base = env.SITE_URL || "https://localhost";
  const res = await app.fetch(new Request(new URL(path, base), { method, headers: { authorization: `Bearer ${secret}` } }), env, ctx);
  if (!res.ok) console.error(`[edgepress] scheduled ${path.split("?")[0]} failed: ${res.status}`);
}

const worker = {
  // Staging lock and edge page cache in front of the app (see edge.mjs).
  fetch: withEdge((request, env, ctx) => app.fetch(request, env, ctx)),
  async scheduled(event, env, ctx) {
    const jobs = [];
    if (event.cron === DAILY) {
      jobs.push(run(env, ctx, "/api/admin/backup?archive=1", "POST", env.EDGEPRESS_BACKUP_TOKEN));
      jobs.push(run(env, ctx, "/api/cron/followups", "GET", env.CRON_SECRET));
      if (new Date(event.scheduledTime).getUTCDay() === 1) jobs.push(run(env, ctx, "/api/cron/digest", "GET", env.CRON_SECRET));
    } else {
      jobs.push(run(env, ctx, "/api/cron/bookings", "POST", env.CRON_SECRET));
      jobs.push(run(env, ctx, "/api/cron/webhooks", "GET", env.CRON_SECRET));
      jobs.push(run(env, ctx, "/api/cron/records", "POST", env.CRON_SECRET));
    }
    ctx.waitUntil(Promise.allSettled(jobs));
  },
};

export default worker;
