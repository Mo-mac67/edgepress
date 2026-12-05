import "server-only";
import { randomBytes } from "node:crypto";
import { atomicUpdate, deleteJsonDocs, listJsonDocs, readJsonDocsByPrefix, writeJsonDoc } from "./storage";

/**
 * 4.0 error log: server errors (pages, API routes, server actions) and errors in the admin's browser, each with a
 * reference the visitor or team member sees ("Reference: …"), so the owner can find exactly that error. One
 * stored document per error (no shared document to race on), the newest 300 kept. The same error on the same
 * address is stored at most once a minute per server instance, so an error on every request cannot flood
 * storage. Query strings are never stored (they can hold tokens).
 * 4.1: every reference handed out can be found: a repeat within the minute returns the stored error's reference
 * (API errors) or is added to its `refs` (page errors, whose reference Next.js shows), with a count. Messages and
 * stacks are scrubbed of what looks like a secret or personal data (keys, tokens, emails, phone and card numbers).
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
  /** 4.1: the references of repeats within the same minute, and how often it happened. */
  refs?: string[];
  count?: number;
}

const PREFIX = "errlog-";
export const MAX_ERRORS = 300;
const recent = new Map<string, { t: number; id: string; ref: string; extra: number }>();
const MAX_REFS = 20;

/** 4.1: what must never be kept in an error log, replaced by a label. */
const SCRUB: [RegExp, string][] = [
  [/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{8,}/g, "[stripe-key]"],
  [/\bwhsec_[A-Za-z0-9]{8,}/g, "[webhook-secret]"],
  [/\bAIza[\w-]{30,}/g, "[google-key]"],
  [/\b(?:AC|SK)[0-9a-f]{32}\b/g, "[twilio-id]"],
  [/\bre_[A-Za-z0-9_]{16,}/g, "[resend-key]"],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, "[github-token]"],
  [/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, "[jwt]"],
  [/\b(Bearer|Basic)\s+[\w.+/=-]{8,}/gi, "$1 [secret]"],
  [/\b(password|passwd|secret|token|api[_-]?key|authorization|cookie|session)(["']?\s*[:=]\s*["']?)[^\s"',;&]{4,}/gi, "$1$2[secret]"],
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[email]"],
  [/(?<![\w/.-])\+?\d[\d\s().-]{8,}\d(?![\w/.-])/g, "[number]"],
  [/\b[0-9a-f]{40,}\b/gi, "[hex]"],
  [/\?[^\s"'#]*=[^\s"'#]*/g, "?[query]"],
];
export function scrub(s: string): string {
  let out = s;
  for (const [re, label] of SCRUB) out = out.replace(re, label);
  return out;
}

export function newRef(): string {
  return `E${randomBytes(5).toString("hex").toUpperCase()}`;
}

/** Control flow Next.js throws (not found, redirects): never errors. */
export function isControlFlow(e: unknown): boolean {
  const digest = String((e as { digest?: unknown })?.digest ?? "");
  return /^(NEXT_(NOT_FOUND|REDIRECT|HTTP_ERROR_FALLBACK)|DYNAMIC_SERVER_USAGE|BAILOUT_TO_CLIENT_SIDE_RENDERING)/.test(digest);
}

const clip = (s: unknown, n: number) => scrub(String(s ?? "").slice(0, n * 2)).replace(/\s+$/g, "").slice(0, n);

/** Stores one error (best effort: a failure to log never becomes a second error). Returns its reference. */
export async function recordError(input: { ref?: string; kind: ErrorKind; message: unknown; stack?: unknown; path?: unknown; method?: unknown; route?: unknown }): Promise<string> {
  const ref = /^[\w-]{4,40}$/.test(String(input.ref ?? "")) ? String(input.ref) : newRef();
  const path = clip(String(input.path ?? "").split("?")[0].split("#")[0], 300) || undefined;
  const message = clip(input.message, 600) || "(no message)";
  const key = `${input.kind}|${message}|${path ?? ""}`;
  const now = Date.now();
  const seen = recent.get(key);
  if (seen && seen.t > now - 60_000) {
    // A repeat: no new entry. A generated reference is replaced by the stored one; a given one (a page error's
    // digest, which the visitor already sees) is added to the stored entry, up to MAX_REFS a minute.
    if (!input.ref || seen.ref === ref) { await bump(seen.id, undefined); return seen.ref; }
    if (seen.extra < MAX_REFS) { seen.extra++; await bump(seen.id, ref); }
    else await bump(seen.id, undefined);
    return ref;
  }
  if (recent.size > 500) for (const [k, v] of recent) if (v.t < now - 60_000) recent.delete(k);
  const id = `${now.toString(36).padStart(9, "0")}-${randomBytes(3).toString("hex")}`;
  recent.set(key, { t: now, id, ref, extra: 0 });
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

/** One more occurrence of a stored error (and its reference, when given). Best effort. */
async function bump(id: string, ref: string | undefined): Promise<void> {
  try {
    await atomicUpdate<ErrorEntry | null, null>(`${PREFIX}${id}.json`, null, (cur) => cur
      ? { next: { ...cur, count: (cur.count ?? 1) + 1, ...(ref && !cur.refs?.includes(ref) ? { refs: [...(cur.refs ?? []), ref].slice(-MAX_REFS) } : {}) }, result: null }
      : { result: null });
  } catch { /* storage without atomic updates (KV): the count is skipped */ }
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
