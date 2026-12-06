import "server-only";
import { randomUUID } from "node:crypto";
import { atomicUpdate, deleteJsonDocs, listJsonDocs, readJsonDoc, restoreJsonDocs, writeJsonDoc } from "./storage";
import {
  REPORT_KEY, addSummary, buildContext, buildQueue, customTypeSlug, emptySummary, importItems, importMediaList, importRedirects, inspectWxr, mediaHosts,
  rewriteImportedMedia, type ImportContext, type ImportSummary, type QueueItem, type ReportLine,
} from "./wp-import";

/**
 * WordPress import as a server-side job. The export is uploaded once and parsed once into stored batches;
 * after that every step reads only its own batch. Steps run while the admin page is open, and the scheduler
 * keeps going (one step every 15 minutes) if the tab is closed. A lease stops two steps from running at once.
 *
 * Stages: content (pages, posts, custom types; redirects with the last batch) → review (only when slugs
 * already existed: the owner chooses to replace them or keep theirs) → media (files downloaded into your
 * storage, a few per step) → rewrite (content pointed at the local copies) → done.
 */
const JOB_KEY = "wp-import-job.json";
const META_KEY = "wp-import-meta.json";
const ITEMS_PREFIX = "wp-import-items-";
const itemsKey = (n: number) => `${ITEMS_PREFIX}${String(n).padStart(4, "0")}.json`;
/** Items per step: pages and posts are written in one go each, so this bounds CPU time, not queries. */
const BATCH = 25;
const MEDIA_PER_STEP = 5;
const LEASE_MS = 90_000;
const CHUNK_BYTES = 400_000;
const REPORT_MAX = 5000;

export type WpJobStage = "content" | "review" | "media" | "rewrite" | "done" | "failed";
export type WpJob = {
  id: string;
  createdAt: string;
  updatedAt: string;
  siteUrl?: string;
  stage: WpJobStage;
  /** Next queue position (content stage). */
  next: number;
  total: number;
  chunkStarts: number[];
  /** Second pass over content that already existed, when the owner chose to replace it. */
  replacing?: boolean;
  media: { total: number; done: string[]; failed: number };
  urlMap: Record<string, string>;
  summary: ImportSummary;
  lease?: { id: string; until: number };
  error?: string;
};
type Meta = {
  ctx: ImportContext;
  redirects: { from: string; to: string }[];
  attachments: { url: string; title?: string }[];
  /** Hosts the media is downloaded from, approved by the owner when they started the import. */
  hosts: string[];
  /** Set for the replace pass: only these slugs are imported again. */
  only?: { pages: string[]; posts: string[] };
};

export async function getWpJob(): Promise<WpJob | null> {
  return readJsonDoc<WpJob | null>(JOB_KEY, null);
}

/** True while a job is waiting for steps (the scheduler checks this cheaply). */
export const jobActive = (job: WpJob | null): job is WpJob => !!job && (job.stage === "content" || job.stage === "media" || job.stage === "rewrite");

/** Parses the export once and stores it as batches. Replaces any earlier (finished or abandoned) job. */
export async function startWpJob(xml: string, options: { replace?: boolean; publish?: boolean }): Promise<WpJob> {
  const plan = inspectWxr(xml);
  const queue = buildQueue(plan);
  const chunks: QueueItem[][] = [];
  const chunkStarts: number[] = [];
  let current: QueueItem[] = [], size = 0;
  queue.forEach((q, i) => {
    const n = JSON.stringify(q).length;
    if (current.length && size + n > CHUNK_BYTES) { chunks.push(current); current = []; size = 0; }
    if (!current.length) chunkStarts.push(i);
    current.push(q);
    size += n;
  });
  if (current.length) chunks.push(current);

  // Running the same export again (for example to replace what was skipped): files already downloaded stay.
  const previous = await getWpJob();
  const carry = previous && previous.siteUrl === plan.siteUrl ? previous : null;
  const attachments = plan.attachments.filter((a) => a.attachmentUrl).map((a) => ({ url: a.attachmentUrl!, title: a.title }));
  const summary = emptySummary(plan);
  const now = new Date().toISOString();
  const job: WpJob = {
    id: randomUUID(), createdAt: now, updatedAt: now, siteUrl: plan.siteUrl,
    stage: queue.length ? "content" : attachments.length ? "media" : "done",
    next: 0, total: queue.length, chunkStarts,
    media: { total: attachments.length, done: carry ? carry.media.done : [], failed: 0 },
    urlMap: carry ? carry.urlMap : {}, summary,
  };
  // Nothing but redirects: create them now, the job has nothing else to do.
  if (!queue.length) summary.redirects = await importRedirects(plan.redirects);
  const meta: Meta = { ctx: buildContext(plan, options), redirects: plan.redirects, attachments, hosts: mediaHosts(attachments) };
  const stale = (await listJsonDocs(ITEMS_PREFIX)).filter((k) => !chunks.some((_, n) => itemsKey(n) === k));
  await restoreJsonDocs([
    ...chunks.map((c, n) => [itemsKey(n), c] as const),
    [META_KEY, meta] as const,
    [REPORT_KEY, plan.skippedItems.slice(0, REPORT_MAX)] as const,
    [JOB_KEY, job] as const,
  ]);
  if (stale.length) await deleteJsonDocs(stale);
  return job;
}

async function cleanUp(): Promise<void> {
  await deleteJsonDocs([...(await listJsonDocs(ITEMS_PREFIX)), META_KEY]);
}

export async function cancelWpJob(): Promise<WpJob | null> {
  const job = await atomicUpdate<WpJob | null, WpJob | null>(JOB_KEY, null, (j) => {
    if (!j || j.stage === "done" || j.stage === "failed") return { result: j };
    const next: WpJob = { ...j, stage: "failed", error: "Stopped by the owner", lease: undefined, updatedAt: new Date().toISOString() };
    return { next, result: next };
  });
  await cleanUp();
  return job;
}

/**
 * The owner's answer when imported slugs already existed. Replace: a second pass imports only those items,
 * over the existing ones (live ones are staged for approval). Keep: the import goes on without them.
 */
export async function resolveWpJob(replace: boolean): Promise<WpJob | null> {
  const job = await getWpJob();
  if (!job || job.stage !== "review") return job;
  const meta = await readJsonDoc<Meta | null>(META_KEY, null);
  if (!meta) return failJob(job, "The import's stored data is missing. Start the import again.");
  const afterContent: WpJobStage = meta.attachments.length ? "media" : "done";
  if (replace) {
    const only = { pages: job.summary.collisions.pages, posts: job.summary.collisions.posts };
    const summary: ImportSummary = {
      ...job.summary,
      pages: { ...job.summary.pages, skipped: job.summary.pages.skipped - only.pages.length },
      posts: { ...job.summary.posts, skipped: job.summary.posts.skipped - only.posts.length },
      collisions: { pages: [], posts: [] },
    };
    await restoreJsonDocs([
      [META_KEY, { ...meta, ctx: { ...meta.ctx, replace: true }, only }] as const,
      [JOB_KEY, { ...job, stage: "content", next: 0, replacing: true, summary, updatedAt: new Date().toISOString() }] as const,
    ]);
  } else {
    await writeJsonDoc(JOB_KEY, { ...job, stage: afterContent, updatedAt: new Date().toISOString() });
  }
  if (!replace && afterContent === "done") await cleanUp();
  return getWpJob();
}

async function failJob(job: WpJob, error: string): Promise<WpJob> {
  const next: WpJob = { ...job, stage: "failed", error, lease: undefined, updatedAt: new Date().toISOString() };
  await writeJsonDoc(JOB_KEY, next);
  return next;
}

/** The queue items of this step: up to BATCH from the current batch, skipping what the replace pass leaves out. */
function takeItems(chunk: QueueItem[], start: number, from: number, only?: Meta["only"]): { items: QueueItem[]; next: number } {
  const pages = only ? new Set(only.pages) : null;
  const posts = only ? new Set(only.posts) : null;
  const items: QueueItem[] = [];
  let i = from - start;
  for (; i < chunk.length && items.length < BATCH; i++) {
    const q = chunk[i];
    if (only && !(q.kind === "page" ? pages!.has(q.it.slug) : q.kind === "post" ? posts!.has(q.it.slug) : false)) continue;
    items.push(q);
  }
  return { items, next: start + i };
}

/** Runs one step of the current job. Returns the job as it stands (unchanged while another step holds the lease). */
export async function runWpJobStep(): Promise<WpJob | null> {
  const leaseId = randomUUID();
  const job = await atomicUpdate<WpJob | null, WpJob | null>(JOB_KEY, null, (j) => {
    if (!jobActive(j)) return { result: j };
    if (j.lease && j.lease.until > Date.now()) return { result: j };
    const next = { ...j, lease: { id: leaseId, until: Date.now() + LEASE_MS } };
    return { next, result: next };
  });
  if (!jobActive(job) || job.lease?.id !== leaseId) return job;

  let next: WpJob = { ...job, error: undefined };
  let finished = false;
  try {
    const meta = await readJsonDoc<Meta | null>(META_KEY, null);
    if (!meta) throw new Error("The import's stored data is missing. Start the import again.");
    const afterContent: WpJobStage = meta.attachments.length ? "media" : "done";
    if (job.stage === "content") {
      let ci = 0;
      for (let i = 0; i < job.chunkStarts.length; i++) if (job.chunkStarts[i] <= job.next) ci = i;
      const chunk = await readJsonDoc<QueueItem[] | null>(itemsKey(ci), null);
      if (!chunk) throw new Error("The import's stored data is incomplete. Start the import again.");
      const { items, next: pos } = takeItems(chunk, job.chunkStarts[ci], job.next, meta.only);
      if (items.length) {
        const report = await readJsonDoc<ReportLine[]>(REPORT_KEY, []);
        const batch = emptySummary({ attachments: [], skipped: [] });
        await importItems(items, meta.ctx, batch, report);
        next.summary = { ...addSummary(job.summary, batch), mediaPending: job.summary.mediaPending, notImported: job.summary.notImported };
        await writeJsonDoc(REPORT_KEY, report.slice(0, REPORT_MAX));
      }
      next.next = pos;
      if (pos >= job.total) {
        if (!job.replacing) next.summary.redirects = await importRedirects(meta.redirects);
        const collided = next.summary.collisions.pages.length + next.summary.collisions.posts.length;
        next.stage = !job.replacing && collided ? "review" : afterContent;
      }
    } else if (job.stage === "media") {
      const r = await importMediaList(meta.attachments, MEDIA_PER_STEP, job.media.done, meta.hosts ?? []);
      next.urlMap = { ...job.urlMap, ...r.urlMap };
      next.media = { ...job.media, done: [...job.media.done, ...Object.keys(r.urlMap), ...r.failed.map((f) => f.url)], failed: job.media.failed + r.failed.length };
      if (r.failed.length) {
        const report = await readJsonDoc<ReportLine[]>(REPORT_KEY, []);
        for (const f of r.failed) report.push({ type: "attachment", title: f.url.split("/").pop() ?? f.url, link: f.url, reason: `file not downloaded: ${f.reason}` });
        await writeJsonDoc(REPORT_KEY, report.slice(0, REPORT_MAX));
      }
      if (r.remaining <= 0) next.stage = "rewrite";
    } else if (job.stage === "rewrite") {
      await rewriteImportedMedia(job.urlMap, Object.keys(meta.ctx.customKeys).map(customTypeSlug));
      next.stage = "done";
    }
    finished = next.stage === "done";
  } catch (e) {
    const message = e instanceof Error ? e.message : "Import step failed";
    // Missing stored data cannot recover; anything else (a network error, a busy document) is retried next step.
    next = { ...job, error: message, ...(/Start the import again/.test(message) ? { stage: "failed" as const } : {}) };
  }
  next.updatedAt = new Date().toISOString();
  const saved = await atomicUpdate<WpJob | null, WpJob | null>(JOB_KEY, null, (j) =>
    j?.lease?.id === leaseId ? { next: { ...next, lease: undefined }, result: { ...next, lease: undefined } } : { result: j },
  );
  if (finished) await cleanUp().catch(() => {});
  return saved;
}

/** Progress for the admin, 0–1 across all stages. */
export function jobProgress(job: WpJob): number {
  if (job.stage === "done") return 1;
  const content = job.replacing ? 1 : job.total ? Math.min(1, job.next / job.total) : 1;
  const media = job.media.total ? Math.min(1, job.media.done.length / job.media.total) : 1;
  return Math.round((content * 0.6 + media * 0.35 + (job.stage === "rewrite" ? 0.05 : 0)) * 100) / 100;
}
