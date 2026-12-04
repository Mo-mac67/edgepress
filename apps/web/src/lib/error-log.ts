import "server-only";
import { randomBytes } from "node:crypto";
import { deleteJsonDocs, listJsonDocs, readJsonDocsByPrefix, writeJsonDoc } from "./storage";

/**
 * 4.0 error log: server errors (pages, API routes, server actions) and errors in the admin's browser, each with a
 * reference the visitor or team member sees ("Reference: …"), so the owner can find exactly that error. One
 * stored document per error (no shared document to race on), the newest 300 kept. The same error on the same
 * address is stored at most once a minute per server instance, so an error on every request cannot flood
 * storage. Query strings are never stored (they can hold tokens).
 */
export type ErrorKind = "page" | "api" | "action" | "browser";
export interface ErrorEntry {
  id: string;
  at: string;
  /** What the person who hit the error sees (a page error's digest, or a generated one). */
  ref: string;
  kind: ErrorKind;
  message: string;
  stack?: string;
  path?: string;
  method?: string;
  /** The route pattern (e.g. /[lang]/[...slug]). */
  route?: string;
}

const PREFIX = "errlog-";
export const MAX_ERRORS = 300;
const recent = new Map<string, number>();

export function newRef(): string {
  return `E${randomBytes(5).toString("hex").toUpperCase()}`;
}

/** Control flow Next.js throws (not found, redirects): never errors. */
export function isControlFlow(e: unknown): boolean {
  const digest = String((e as { digest?: unknown })?.digest ?? "");
  return /^(NEXT_(NOT_FOUND|REDIRECT|HTTP_ERROR_FALLBACK)|DYNAMIC_SERVER_USAGE|BAILOUT_TO_CLIENT_SIDE_RENDERING)/.test(digest);
}

const clip = (s: unknown, n: number) => String(s ?? "").replace(/\s+$/g, "").slice(0, n);

/** Stores one error (best effort: a failure to log never becomes a second error). Returns its reference. */
export async function recordError(input: { ref?: string; kind: ErrorKind; message: unknown; stack?: unknown; path?: unknown; method?: unknown; route?: unknown }): Promise<string> {
  const ref = /^[\w-]{4,40}$/.test(String(input.ref ?? "")) ? String(input.ref) : newRef();
  const path = clip(String(input.path ?? "").split("?")[0].split("#")[0], 300) || undefined;
  const message = clip(input.message, 600) || "(no message)";
  const key = `${input.kind}|${message}|${path ?? ""}`;
  const now = Date.now();
  if ((recent.get(key) ?? 0) > now - 60_000) return ref;
  recent.set(key, now);
  if (recent.size > 500) for (const [k, t] of recent) if (t < now - 60_000) recent.delete(k);
  const id = `${now.toString(36).padStart(9, "0")}-${randomBytes(3).toString("hex")}`;
  const entry: ErrorEntry = {
    id, at: new Date(now).toISOString(), ref, kind: input.kind, message,
    ...(input.stack ? { stack: clip(input.stack, 4000) } : {}),
    ...(path ? { path } : {}),
    ...(input.method ? { method: clip(input.method, 10) } : {}),
    ...(input.route ? { route: clip(input.route, 200) } : {}),
  };
  try {
    await writeJsonDoc(`${PREFIX}${id}.json`, entry);
    if (Math.random() < 0.1) await prune();
  } catch (e) {
    console.error("[edgepress] could not store an error", e);
  }
  return ref;
}

/** Keeps the newest MAX_ERRORS (ids sort by time). */
async function prune(): Promise<void> {
  const keys = (await listJsonDocs(PREFIX)).filter((k) => k.endsWith(".json")).sort();
  if (keys.length > MAX_ERRORS) await deleteJsonDocs(keys.slice(0, keys.length - MAX_ERRORS));
}

export async function getErrors(): Promise<ErrorEntry[]> {
  const items = await readJsonDocsByPrefix<ErrorEntry | null>(PREFIX);
  return items.map((x) => x.value).filter((x): x is ErrorEntry => !!x && typeof x.id === "string").sort((a, b) => b.id.localeCompare(a.id)).slice(0, MAX_ERRORS);
}

export async function clearErrors(): Promise<number> {
  const keys = await listJsonDocs(PREFIX);
  if (keys.length) await deleteJsonDocs(keys);
  return keys.length;
}
