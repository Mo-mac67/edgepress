import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { join } from "node:path";
import { rmSync } from "node:fs";
import { FakeD1 } from "../helpers/fake-d1";

// The WordPress import runs as a server-side job: one upload, then bounded steps. Every step must stay inside
// D1's limit of 50 queries per request (Workers Free), and so must one whole scheduled run.
const LIMIT = 40;
vi.setConfig({ testTimeout: 180_000 });

const d1 = new FakeD1(join(__dirname, "../../migrations"));
const dir = join(__dirname, `../../.tmp-wpjob-${process.pid}`);
process.env.EDGEPRESS_STORAGE = "d1";
process.env.EDGEPRESS_MEDIA = "fs";
process.env.DATA_DIR = dir;
process.env.CRON_SECRET = "c".repeat(40);
delete process.env.EDGEPRESS_OUTBOUND_HOSTS;

import { setPlatformEnvSource } from "@edgepress/core/platform";
import { listJsonDocs, readJsonDoc } from "@/lib/storage";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
const MEDIA = (n: number) => `https://media.oldsite.com/wp-content/uploads/img-${n}.png`;
const item = (type: string, slug: string, body: string, extra = "") => `<item><title>${slug}</title><link>https://oldsite.com/${slug}/</link>
<content:encoded><![CDATA[${body}]]></content:encoded><excerpt:encoded></excerpt:encoded><wp:post_name>${slug}</wp:post_name>
<wp:status>publish</wp:status><wp:post_type>${type}</wp:post_type>${extra}</item>`;
const meta = (k: string, v: string) => `<wp:postmeta><wp:meta_key>${k}</wp:meta_key><wp:meta_value><![CDATA[${v}]]></wp:meta_value></wp:postmeta>`;

const WXR = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:wp="http://wordpress.org/export/1.2/"><channel>
<wp:base_site_url>https://oldsite.com</wp:base_site_url>
${Array.from({ length: 140 }, (_, i) => item("page", `page-${i}`, `<p>Page ${i} ${"lorem ipsum ".repeat(200)}</p><img src="${MEDIA(i % 12)}">`)).join("\n")}
${Array.from({ length: 220 }, (_, i) => item("post", `post-${i}`, `<p>Post ${i}</p>`, `<wp:post_date>2024-01-01 10:00:00</wp:post_date>`)).join("\n")}
${Array.from({ length: 60 }, (_, i) => item("portfolio", `work-${i}`, `<p>Work ${i}</p>`, meta("client", `Client ${i}`) + meta("_client", "field_abc123def"))).join("\n")}
${Array.from({ length: 12 }, (_, i) => `<item><title>img-${i}</title><link>https://oldsite.com/img-${i}/</link><wp:post_id>${1000 + i}</wp:post_id><wp:post_name>img-${i}</wp:post_name><wp:status>inherit</wp:status><wp:post_type>attachment</wp:post_type><wp:attachment_url>${MEDIA(i)}</wp:attachment_url></item>`).join("\n")}
</channel></rss>`;

async function measure<T>(fn: () => Promise<T>): Promise<{ result: T; queries: number }> {
  const before = d1.queries;
  const result = await fn();
  return { result, queries: d1.queries - before };
}

const fetched: string[] = [];
beforeAll(() => {
  setPlatformEnvSource(() => ({ APP_DB: d1 }));
  vi.stubGlobal("fetch", async (input: string | URL) => {
    const url = String(input);
    fetched.push(url);
    if (url.startsWith("https://media.oldsite.com/")) return new Response(PNG, { status: 200, headers: { "content-type": "image/png" } });
    return new Response("not found", { status: 404 });
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

describe("WordPress import job", () => {
  it("runs a large export in bounded steps, asks about existing pages, and cleans up", async () => {
    const { savePages, getPages, getPosts } = await import("@/lib/cms-store");
    await savePages([{ id: "mine", slug: "page-3", status: "draft", title: { en: "Mine", fr: "Mine" }, description: { en: "", fr: "" }, blocks: [], updatedAt: new Date().toISOString() } as never]);
    const { startWpJob, runWpJobStep, resolveWpJob, getWpJob } = await import("@/lib/wp-job");

    const start = await measure(() => startWpJob(WXR, {}));
    expect(start.result.total).toBe(140 + 220 + 60);
    expect(start.result.chunkStarts.length).toBeGreaterThan(1); // stored as several batches
    expect(start.queries).toBeLessThanOrEqual(LIMIT);

    // Two steps at once (two tabs, or a tab and the scheduler): only one does the work.
    await Promise.all([runWpJobStep(), runWpJobStep()]);
    const afterTwo = await getWpJob();
    expect(afterTwo!.next).toBe(25);

    let worst = 0, steps = 0;
    let job = afterTwo;
    while (job && job.stage === "content" && steps < 100) {
      const m = await measure(() => runWpJobStep());
      worst = Math.max(worst, m.queries);
      job = m.result;
      steps++;
    }
    expect(job!.stage).toBe("review");
    expect(job!.summary.collisions.pages).toEqual(["page-3"]);
    expect((await getPages()).find((p) => p.slug === "page-3")!.id).toBe("mine"); // kept until the owner decides

    // The scheduler never decides for the owner.
    expect((await runWpJobStep())!.stage).toBe("review");

    job = await resolveWpJob(true);
    expect(job!.stage).toBe("content");
    while (job && job.stage !== "done" && job.stage !== "failed" && steps < 200) {
      const m = await measure(() => runWpJobStep());
      worst = Math.max(worst, m.queries);
      job = m.result;
      steps++;
    }
    console.info("[wp-job] steps", steps, "worst queries", worst);
    expect(job!.stage).toBe("done");
    expect(worst).toBeLessThanOrEqual(LIMIT);

    const pages = await getPages();
    expect(pages.filter((p) => /^page-\d+$/.test(p.slug))).toHaveLength(140);
    const replaced = pages.find((p) => p.slug === "page-3")!;
    expect(replaced.id).toBe("mine"); // replaced in place
    expect(replaced.rawHtml ?? JSON.stringify(replaced.blocks)).toContain("/api/media/wp-import/"); // pointed at the local copy
    expect(JSON.stringify(pages)).not.toContain("media.oldsite.com");
    expect((await getPosts()).filter((p) => /^post-\d+$/.test(p.slug))).toHaveLength(220);
    const { getEntries } = await import("@/lib/content-store");
    expect(await getEntries("portfolio")).toHaveLength(60);
    expect(job!.summary.pages).toMatchObject({ created: 139, replaced: 1, skipped: 0 });
    expect(job!.media).toMatchObject({ total: 12, failed: 0 });
    // The media host came from the export the owner approved; nothing else was fetched.
    expect(new Set(fetched).size).toBe(12);
    expect(fetched.every((u) => u.startsWith("https://media.oldsite.com/"))).toBe(true);

    const { getRedirects } = await import("@/lib/redirects-store");
    const redirects = await getRedirects();
    expect(redirects.filter((r) => r.requireLive).length).toBeGreaterThan(0);

    // Stored batches are gone; the job and the report stay.
    expect(await listJsonDocs("wp-import-items-")).toEqual([]);
    expect(await readJsonDoc("wp-import-meta.json", null)).toBeNull();
    expect(await getWpJob()).toMatchObject({ stage: "done" });
  });

  it("is continued by the scheduler, inside one run's query budget", async () => {
    const { startWpJob, getWpJob } = await import("@/lib/wp-job");
    const { runRecordMigrations } = await import("@/lib/records-migrate");
    for (let i = 0; i < 40 && !(await runRecordMigrations()).idle; i++);
    await startWpJob(WXR, { replace: true });
    const { POST: records } = await import("@/app/api/cron/records/route");
    const { POST: bookings } = await import("@/app/api/cron/bookings/route");
    const { GET: webhooks } = await import("@/app/api/cron/webhooks/route");
    const auth = { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } };
    // One 15-minute scheduled run calls all three in the same Worker invocation.
    const run = await measure(async () => {
      await bookings(new Request("https://x/api/cron/bookings", { method: "POST", ...auth }));
      await webhooks(new Request("https://x/api/cron/webhooks", auth));
      return (await records(new Request("https://x/api/cron/records", { method: "POST", ...auth }))).json();
    });
    console.info("[wp-job] scheduled run queries", run.queries);
    expect(run.result.wpImport).toBe("content");
    expect((await getWpJob())!.next).toBe(25);
    expect(run.queries).toBeLessThanOrEqual(50);
  });
});
