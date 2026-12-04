import "server-only";
import { randomUUID } from "node:crypto";
import { appendLogItem, readAppendLog } from "./append-log";
import { atomicUpdate, deleteJsonDoc, readJsonDoc, writeJsonDoc } from "./storage";

/**
 * AI Studio records (3.8): one job per clone (or other long AI task), its log lines, what it created, and the
 * cloud capture settings. Jobs never hold passwords or page content, only addresses, counts and results.
 */
export interface StudioJob {
  id: string;
  kind: "clone" | "template";
  title: string;
  source: string;
  status: "planned" | "applying" | "done" | "failed" | "stopped";
  mode?: string;
  locale?: string;
  createdAt: string;
  updatedAt: string;
  by?: string;
  /** Hosts the owner approved for this job's downloads (cloud capture, pictures from other sites). */
  approvedHosts?: string[];
  results?: {
    pages?: { n: number; id: string; slug: string; title: string; home?: boolean; coverage?: number; exact?: number; native?: number }[];
    forms?: string[]; redirects?: number; media?: number; design?: boolean;
  };
  notes?: string[];
  usage?: { aiCalls?: number; browserSeconds?: number };
}
export interface StudioLog { id: string; at: string; level: "info" | "warn" | "error"; message: string; data?: unknown }

const JOBS = "studio-jobs.json";
const LOGS = (id: string) => `studio-log-${id}-item-`;
const SETTINGS = "studio-settings.json";
const MAX_JOBS = 200;

export async function getJobs(): Promise<StudioJob[]> {
  return (await readJsonDoc<StudioJob[]>(JOBS, [])).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export async function getJob(id: string): Promise<StudioJob | null> {
  return (await getJobs()).find((j) => j.id === id) ?? null;
}
export async function createJob(input: Pick<StudioJob, "kind" | "title" | "source"> & Partial<StudioJob>, by: string): Promise<StudioJob> {
  const now = new Date().toISOString();
  const job: StudioJob = { status: "planned", ...input, id: randomUUID().slice(0, 12), createdAt: now, updatedAt: now, by };
  await atomicUpdate<StudioJob[], void>(JOBS, [], (jobs) => ({ next: [job, ...jobs].slice(0, MAX_JOBS), result: undefined }));
  return job;
}
/** Merges `patch` into a job; results and notes are merged, not replaced. */
export async function updateJob(id: string, patch: Partial<StudioJob>): Promise<StudioJob | null> {
  return atomicUpdate<StudioJob[], StudioJob | null>(JOBS, [], (jobs) => {
    const cur = jobs.find((j) => j.id === id);
    if (!cur) return { result: null };
    const next: StudioJob = {
      ...cur, ...patch, id: cur.id, kind: cur.kind, createdAt: cur.createdAt, updatedAt: new Date().toISOString(),
      results: patch.results ? { ...cur.results, ...patch.results, pages: mergePages(cur.results?.pages, patch.results.pages), forms: [...new Set([...(cur.results?.forms ?? []), ...(patch.results.forms ?? [])])] } : cur.results,
      notes: patch.notes ? [...new Set([...(cur.notes ?? []), ...patch.notes])].slice(0, 200) : cur.notes,
      usage: patch.usage ? { aiCalls: (cur.usage?.aiCalls ?? 0) + (patch.usage.aiCalls ?? 0), browserSeconds: (cur.usage?.browserSeconds ?? 0) + (patch.usage.browserSeconds ?? 0) } : cur.usage,
      approvedHosts: patch.approvedHosts ? [...new Set([...(cur.approvedHosts ?? []), ...patch.approvedHosts.map((h) => h.toLowerCase())])].slice(0, 50) : cur.approvedHosts,
    };
    return { next: jobs.map((j) => (j.id === id ? next : j)), result: next };
  });
}
function mergePages(a: NonNullable<StudioJob["results"]>["pages"] = [], b: NonNullable<StudioJob["results"]>["pages"] = []) {
  const map = new Map(a.map((p) => [p.n, p]));
  for (const p of b) map.set(p.n, { ...map.get(p.n), ...p });
  return [...map.values()].sort((x, y) => x.n - y.n);
}
export async function deleteJob(id: string): Promise<boolean> {
  const logs = await getLogs(id);
  await Promise.all(logs.map((l) => deleteJsonDoc(`${LOGS(id)}${l.id}.json`).catch(() => {})));
  return atomicUpdate<StudioJob[], boolean>(JOBS, [], (jobs) => (jobs.some((j) => j.id === id) ? { next: jobs.filter((j) => j.id !== id), result: true } : { result: false }));
}

let logSeq = 0;
export async function addLog(jobId: string, entries: Omit<StudioLog, "id" | "at">[]): Promise<void> {
  const at = new Date().toISOString();
  await Promise.all(entries.slice(0, 50).map((e, i) => {
    // Time, then a counter: lines written in the same millisecond keep the order they were written in.
    const id = `${Date.now().toString(36).padStart(9, "0")}-${(logSeq++ % 1_679_616).toString(36).padStart(4, "0")}-${String(i).padStart(2, "0")}-${randomUUID().slice(0, 4)}`;
    const data = e.data === undefined ? undefined : JSON.stringify(e.data).length <= 20_000 ? e.data : "(too large to keep)";
    return appendLogItem(LOGS(jobId), id, { id, at, level: ["info", "warn", "error"].includes(e.level) ? e.level : "info", message: String(e.message).slice(0, 1000), ...(data !== undefined ? { data } : {}) }).catch(() => {});
  }));
}
export async function getLogs(jobId: string): Promise<StudioLog[]> {
  const rows = await readAppendLog<StudioLog>(`studio-log-${jobId}.json`, LOGS(jobId)).catch(() => []);
  return rows.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
}

/** Cloud capture (Cloudflare Browser Run): the owner's account id and an API token they created for it. */
export interface StudioSettings { browserRun?: { accountId: string; token: string } }
export async function getStudioSettings(): Promise<StudioSettings> {
  return readJsonDoc<StudioSettings>(SETTINGS, {});
}
export async function saveStudioSettings(s: StudioSettings): Promise<void> {
  await writeJsonDoc(SETTINGS, s);
}
