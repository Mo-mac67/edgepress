import "server-only";
import { randomUUID } from "node:crypto";
import { atomicUpdate, readJsonDoc } from "./storage";
import { getPages, getTheme, saveTheme, getActiveLocales } from "./cms-store";
import { signTrustedHtml, trustedHtml, isTrustedHtml } from "./trusted-html";

/**
 * 4.0 code snippets (like the WordPress "Code Snippets" plugin, for what a site on the edge can run: code that runs
 * in the visitor's browser). Each snippet is HTML, CSS or JavaScript with a name, an on/off switch, a place in the
 * page (head, start of body, end of body) and a scope (whole site, chosen pages, or every page but those).
 *
 * Only the owner manages them. Code runs as written only with the signature made when the owner saved it (see
 * trusted-html): a snippet that arrives any other way (a backup of another site, a direct storage write) is shown
 * sanitized, without scripts, until the owner saves it again. Snippets run on the public site only: never in the
 * admin, the editor canvas or the design preview.
 */
export type SnippetType = "html" | "css" | "js";
export type SnippetPlacement = "head" | "body-start" | "body-end";
export type SnippetScope = "site" | "pages" | "except";

export interface CodeSnippet {
  id: string;
  name: string;
  type: SnippetType;
  code: string;
  placement: SnippetPlacement;
  scope: SnippetScope;
  /** Page ids for "pages" (only there) and "except" (everywhere but there). */
  pages: string[];
  enabled: boolean;
  notes?: string;
  /** Signature of the code as rendered (see wrap), made when the owner saved it. */
  sig?: string;
  createdAt: string;
  updatedAt: string;
  updatedBy?: string;
  /** "appearance": the custom code of Appearance before 4.0. */
  migratedFrom?: "appearance";
}

const KEY = "code-snippets.json";
export const MAX_SNIPPETS = 50;
export const MAX_CODE = 100_000;
const TYPES: SnippetType[] = ["html", "css", "js"];
const PLACES: SnippetPlacement[] = ["head", "body-start", "body-end"];
const SCOPES: SnippetScope[] = ["site", "pages", "except"];
const field = (id: string) => `snippet:${id}`;

/** The HTML a snippet puts in the page: CSS in a style tag, JavaScript in a script tag, HTML as it is. */
export function wrap(s: Pick<CodeSnippet, "id" | "type" | "code">): string {
  if (s.type === "css") return `<style data-ep-snippet="${s.id}">${s.code.replace(/<\/style/gi, "<\\/style")}</style>`;
  if (s.type === "js") return `<script data-ep-snippet="${s.id}">${s.code.replace(/<\/script/gi, "<\\/script")}</script>`;
  return s.code;
}

export async function getCodeSnippets(): Promise<CodeSnippet[]> {
  const list = await readJsonDoc<CodeSnippet[]>(KEY, []);
  return Array.isArray(list) ? list : [];
}

function change<R>(fn: (list: CodeSnippet[]) => { next: CodeSnippet[]; result: R } | { result: R }): Promise<R> {
  return atomicUpdate<CodeSnippet[], R>(KEY, [], (cur) => fn(Array.isArray(cur) ? cur : []));
}

export type SnippetInput = Partial<Pick<CodeSnippet, "name" | "type" | "code" | "placement" | "scope" | "pages" | "enabled" | "notes">>;

/** Validates owner input. Returns the fields to store or an error. */
function clean(input: SnippetInput, base?: CodeSnippet): Omit<CodeSnippet, "id" | "createdAt" | "updatedAt" | "sig"> | { error: string } {
  const name = String(input.name ?? base?.name ?? "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!name) return { error: "Give the snippet a name" };
  const type = (input.type ?? base?.type ?? "html") as SnippetType;
  if (!TYPES.includes(type)) return { error: "Unknown snippet type" };
  const code = String(input.code ?? base?.code ?? "");
  if (code.length > MAX_CODE) return { error: `A snippet holds up to ${MAX_CODE / 1000} KB of code` };
  const placement = (input.placement ?? base?.placement ?? (type === "css" ? "head" : "body-end")) as SnippetPlacement;
  if (!PLACES.includes(placement)) return { error: "Unknown place in the page" };
  const scope = (input.scope ?? base?.scope ?? "site") as SnippetScope;
  if (!SCOPES.includes(scope)) return { error: "Unknown scope" };
  const pages = (Array.isArray(input.pages) ? input.pages : base?.pages ?? []).filter((p): p is string => typeof p === "string" && /^[\w-]{1,64}$/.test(p)).slice(0, 200);
  if (scope !== "site" && !pages.length) return { error: "Choose at least one page" };
  const notes = String(input.notes ?? base?.notes ?? "").slice(0, 500) || undefined;
  const enabled = typeof input.enabled === "boolean" ? input.enabled : base?.enabled ?? false;
  return { name, type, code, placement, scope, pages: scope === "site" ? [] : pages, enabled, notes, migratedFrom: base?.migratedFrom };
}

const signed = <T extends Pick<CodeSnippet, "id" | "type" | "code">>(s: T): T & { sig?: string } => ({ ...s, sig: s.code.trim() ? signTrustedHtml(field(s.id), wrap(s)) : undefined });

/** Owner only (the caller checks): saves are signed, so the code runs as written. */
export async function createCodeSnippet(input: SnippetInput, by: string): Promise<CodeSnippet | { error: string }> {
  const c = clean(input);
  if ("error" in c) return c;
  const now = new Date().toISOString();
  return change<CodeSnippet | { error: string }>((list) => {
    if (list.length >= MAX_SNIPPETS) return { result: { error: `Up to ${MAX_SNIPPETS} snippets: delete one first` } };
    const s = signed({ ...c, id: `c${randomUUID().replace(/-/g, "").slice(0, 10)}`, createdAt: now, updatedAt: now, updatedBy: by });
    return { next: [...list, s], result: s };
  });
}

export async function updateCodeSnippet(id: string, input: SnippetInput, by: string): Promise<CodeSnippet | { error: string; status?: number }> {
  return change<CodeSnippet | { error: string; status?: number }>((list) => {
    const cur = list.find((s) => s.id === id);
    if (!cur) return { result: { error: "Snippet not found", status: 404 } };
    const c = clean(input, cur);
    if ("error" in c) return { result: c };
    // Only saving the code signs it: switching a snippet on or moving it never makes unsigned code trusted.
    const merged = { ...cur, ...c, updatedAt: new Date().toISOString(), updatedBy: by };
    const next = "code" in input || "type" in input ? signed(merged) : merged;
    return { next: list.map((s) => (s.id === id ? next : s)), result: next };
  });
}

export async function deleteCodeSnippet(id: string): Promise<CodeSnippet | null> {
  return change<CodeSnippet | null>((list) => {
    const cur = list.find((s) => s.id === id);
    return cur ? { next: list.filter((s) => s.id !== id), result: cur } : { result: null };
  });
}

/** True when the snippet runs as written (signed by the owner on this site). */
export function isTrusted(s: CodeSnippet): boolean {
  return !s.code.trim() || isTrustedHtml(field(s.id), wrap(s), s.sig);
}

/**
 * Appearance's custom code (before 4.0) becomes a snippet: the whole site, end of the body, on. It stays trusted
 * only if it was (signed by the owner); the Appearance field is then emptied, so it runs once.
 */
export async function migrateAppearanceCode(): Promise<boolean> {
  const theme = await getTheme();
  const code = theme.customBodyHtml ?? "";
  if (!code.trim()) return false;
  const wasTrusted = isTrustedHtml("body", code, theme.customBodyHtmlSig);
  const now = new Date().toISOString();
  const made = await change<boolean>((list) => {
    if (list.some((s) => s.migratedFrom === "appearance" && s.code === code)) return { result: true };
    const id = `c${randomUUID().replace(/-/g, "").slice(0, 10)}`;
    const base: CodeSnippet = { id, name: "Custom code (from Appearance)", type: "html", code, placement: "body-end", scope: "site", pages: [], enabled: true, createdAt: now, updatedAt: now, updatedBy: "migration", migratedFrom: "appearance" };
    return { next: [...list, wasTrusted ? signed(base) : base], result: true };
  });
  if (made) await saveTheme({ ...(await getTheme()), customBodyHtml: undefined, customBodyHtmlSig: undefined });
  return made;
}

export type RenderedSnippet = { id: string; placement: SnippetPlacement; html: string };
export type ScopedSnippet = RenderedSnippet & { scope: "pages" | "except"; paths: string[] };

/**
 * What the public site runs: site-wide snippets (rendered in the page's HTML) and scoped ones (run by the browser
 * on the pages they are for, also after moving between pages without a reload). Untrusted code is sanitized.
 */
export async function siteSnippets(): Promise<{ site: RenderedSnippet[]; scoped: ScopedSnippet[] }> {
  const list = (await getCodeSnippets()).filter((s) => s.enabled && s.code.trim());
  if (!list.length) return { site: [], scoped: [] };
  const html = (s: CodeSnippet) => trustedHtml(field(s.id), wrap(s), s.sig);
  const site = list.filter((s) => s.scope === "site").map((s) => ({ id: s.id, placement: s.placement, html: html(s) }));
  const others = list.filter((s) => s.scope !== "site");
  if (!others.length) return { site, scoped: [] };
  const [pages, locales] = await Promise.all([getPages(), getActiveLocales()]);
  const slugOf = new Map(pages.filter((p) => !p.trashed).map((p) => [p.id, p.slug]));
  const scoped = others.map((s) => ({
    id: s.id, placement: s.placement, html: html(s), scope: s.scope as "pages" | "except",
    paths: s.pages.flatMap((id) => (slugOf.has(id) ? locales.map((l) => (slugOf.get(id) ? `/${l}/${slugOf.get(id)}` : `/${l}`)) : [])),
  }));
  return { site, scoped };
}
