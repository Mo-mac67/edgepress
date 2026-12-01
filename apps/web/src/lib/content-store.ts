import "server-only";
import { randomUUID } from "node:crypto";
import { deleteJsonDoc, deleteJsonDocs, readJsonDoc, readJsonDocs, readJsonDocsByPrefix, restoreJsonDocs, writeJsonDoc } from "./storage";

/**
 * Custom Content Types ("Collections") — the headless-CMS core. The owner
 * defines arbitrary content types with typed fields; entries are then created,
 * published and served through the public Content API (see api/content).
 */

export type FieldType = "text" | "textarea" | "richtext" | "number" | "boolean" | "date" | "image" | "select" | "relation";

export interface Field {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
  options?: string[]; // for "select"
  /** for "relation": slug of the target content type. Value = target entry slug. */
  relatesTo?: string;
}

export interface ContentType {
  id: string;
  slug: string; // url-safe, plural, e.g. "products"
  name: string; // human label, e.g. "Products"
  icon?: string;
  fields: Field[];
  createdAt: string;
}

export interface Entry {
  id: string;
  type: string; // ContentType.slug
  slug: string;
  status: "draft" | "published";
  data: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

const TYPES_KEY = "content-types.json";
/** Before 3.3 every type's entries lived in one document; they are moved to one document per entry. */
const entriesKey = (typeSlug: string) => `content-entries-${typeSlug}.json`;
const entryKey = (typeSlug: string, id: string) => `centry.${typeSlug}.${id}.json`;
const entryPrefix = (typeSlug: string) => `centry.${typeSlug}.`;
const uid = () => randomUUID().slice(0, 8);

export function slugify(s: string): string {
  return String(s ?? "").trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
}

// ─── Content types ──────────────────────────────────────
export async function getContentTypes(): Promise<ContentType[]> {
  return readJsonDoc<ContentType[]>(TYPES_KEY, []);
}
export async function getContentType(slug: string): Promise<ContentType | null> {
  return (await getContentTypes()).find((t) => t.slug === slug) ?? null;
}
export async function saveContentType(input: { name: string; slug?: string; icon?: string; fields: Field[] }): Promise<ContentType | { error: string }> {
  const name = String(input.name ?? "").trim().slice(0, 60);
  const slug = slugify(input.slug || name);
  if (!name || !slug) return { error: "Name required" };
  const fields = normalizeFields(input.fields);
  if (fields.length === 0) return { error: "At least one field required" };
  const types = await getContentTypes();
  if (types.some((t) => t.slug === slug)) return { error: "A type with that slug already exists" };
  const type: ContentType = { id: uid(), slug, name, icon: input.icon, fields, createdAt: new Date().toISOString() };
  types.push(type);
  await writeJsonDoc(TYPES_KEY, types);
  return type;
}
export async function updateContentType(slug: string, patch: { name?: string; icon?: string; fields?: Field[] }): Promise<ContentType | null> {
  const types = await getContentTypes();
  const t = types.find((x) => x.slug === slug);
  if (!t) return null;
  if (patch.name) t.name = String(patch.name).trim().slice(0, 60);
  if (patch.icon !== undefined) t.icon = patch.icon;
  if (patch.fields) t.fields = normalizeFields(patch.fields);
  await writeJsonDoc(TYPES_KEY, types);
  return t;
}
export async function deleteContentType(slug: string): Promise<boolean> {
  const types = await getContentTypes();
  const next = types.filter((t) => t.slug !== slug);
  if (next.length === types.length) return false;
  await writeJsonDoc(TYPES_KEY, next);
  // Drop the entries too: every per-entry document and the pre-3.3 aggregate.
  for (const { key } of await readJsonDocsByPrefix<unknown>(entryPrefix(slug))) await deleteJsonDoc(key);
  await deleteJsonDoc(entriesKey(slug));
  return true;
}

function normalizeFields(raw: unknown): Field[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Field[] = [];
  for (const f of raw) {
    const key = slugify(String((f as Field)?.key || (f as Field)?.label || "")).replace(/-/g, "_");
    const label = String((f as Field)?.label || key).slice(0, 60);
    const type = (["text", "textarea", "richtext", "number", "boolean", "date", "image", "select", "relation"] as FieldType[]).includes((f as Field)?.type) ? (f as Field).type : "text";
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const field: Field = { key, label, type };
    if ((f as Field)?.required) field.required = true;
    if (type === "select" && Array.isArray((f as Field).options)) field.options = (f as Field).options!.map((o) => String(o)).filter(Boolean).slice(0, 40);
    if (type === "relation") {
      const target = slugify(String((f as Field)?.relatesTo ?? ""));
      if (!target) continue; // a relation without a target is meaningless
      field.relatesTo = target;
    }
    out.push(field);
  }
  return out.slice(0, 40);
}

// ─── Entries ────────────────────────────────────────────
// One document per entry (`centry.<type>.<id>.json`), indexed for queries on database storage. A pre-3.3
// aggregate is still read and merged (per-entry documents and deletion markers win) until the background
// migration has moved it.
export const MAX_ENTRIES_PER_TYPE = 20000;

async function readEntries(typeSlug: string): Promise<Entry[]> {
  const [legacy, items] = await Promise.all([
    readJsonDoc<Entry[]>(entriesKey(typeSlug), []),
    readJsonDocsByPrefix<Entry | null>(entryPrefix(typeSlug)),
  ]);
  const map = new Map(legacy.map((e) => [e.id, e]));
  for (const { key, value } of items) {
    const id = key.slice(entryPrefix(typeSlug).length, -5);
    if (value === null) map.delete(id);
    else if (value.id === id) map.set(id, value);
  }
  return [...map.values()];
}
async function readEntry(typeSlug: string, id: string): Promise<Entry | null> {
  if (!/^[\w-]{1,120}$/.test(id)) return null;
  const item = await readJsonDoc<Entry | null | undefined>(entryKey(typeSlug, id), undefined);
  if (item !== undefined) return item;
  return (await readJsonDoc<Entry[]>(entriesKey(typeSlug), [])).find((e) => e.id === id) ?? null;
}

export async function getEntries(typeSlug: string): Promise<Entry[]> {
  return (await readEntries(typeSlug)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
export async function getPublishedEntries(typeSlug: string): Promise<Entry[]> {
  return (await getEntries(typeSlug)).filter((e) => e.status === "published");
}
export async function getEntry(typeSlug: string, idOrSlug: string): Promise<Entry | null> {
  const direct = await readEntry(typeSlug, idOrSlug);
  if (direct) return direct;
  return (await readEntries(typeSlug)).find((e) => e.slug === idOrSlug) ?? null;
}
function newEntry(typeSlug: string, type: ContentType, input: { slug?: string; status?: string; data?: Record<string, unknown> }, used: Set<string>, now: string): Entry {
  const base = input.slug || (input.data?.[type.fields[0]?.key] as string) || "entry";
  let slug = slugify(String(base)) || "entry";
  while (used.has(slug)) slug = `${slug}-${uid()}`;
  used.add(slug);
  return { id: uid(), type: typeSlug, slug, status: input.status === "published" ? "published" : "draft", data: input.data ?? {}, createdAt: now, updatedAt: now };
}
export async function createEntry(typeSlug: string, input: { slug?: string; status?: string; data?: Record<string, unknown> }): Promise<Entry | { error: string }> {
  const type = await getContentType(typeSlug);
  if (!type) return { error: "Unknown content type" };
  const entries = await readEntries(typeSlug);
  if (entries.length >= MAX_ENTRIES_PER_TYPE) return { error: `This content type already has ${MAX_ENTRIES_PER_TYPE} entries (the maximum). Archive or delete some first.` };
  const entry = newEntry(typeSlug, type, input, new Set(entries.map((e) => e.slug)), new Date().toISOString());
  await writeJsonDoc(entryKey(typeSlug, entry.id), entry);
  return entry;
}
/** Bulk-create entries (CSV import): one read, then one transactional write on database storage. */
export async function createEntriesBatch(typeSlug: string, inputs: { slug?: string; status?: string; data?: Record<string, unknown> }[]): Promise<number> {
  const type = await getContentType(typeSlug);
  if (!type) return 0;
  const entries = await readEntries(typeSlug);
  const room = Math.max(0, MAX_ENTRIES_PER_TYPE - entries.length);
  const used = new Set(entries.map((e) => e.slug));
  const now = new Date().toISOString();
  const created = inputs.slice(0, room).map((input) => newEntry(typeSlug, type, input, used, now));
  for (let i = 0; i < created.length; i += 500) {
    await restoreJsonDocs(created.slice(i, i + 500).map((e) => [entryKey(typeSlug, e.id), e] as const));
  }
  return created.length;
}

/** Writes changed entries back in one batch (imports); each must already exist in this type. */
export async function replaceEntries(typeSlug: string, entries: Entry[]): Promise<void> {
  for (let i = 0; i < entries.length; i += 500) {
    await restoreJsonDocs(entries.slice(i, i + 500).map((e) => [entryKey(typeSlug, e.id), e] as const));
  }
}

export async function updateEntry(typeSlug: string, id: string, patch: { slug?: string; status?: string; data?: Record<string, unknown> }): Promise<Entry | null> {
  const e = await readEntry(typeSlug, id);
  if (!e) return null;
  const next: Entry = { ...e };
  if (patch.slug) next.slug = slugify(patch.slug) || e.slug;
  if (patch.status) next.status = patch.status === "published" ? "published" : "draft";
  if (patch.data) next.data = patch.data;
  next.updatedAt = new Date().toISOString();
  await writeJsonDoc(entryKey(typeSlug, id), next);
  return next;
}
/**
 * Replaces relation-field values (target entry slugs/ids) with the embedded
 * published target entry. One storage read per distinct target type; drafts
 * never leak through expansion. Unresolvable values stay as the raw slug.
 */
export async function expandRelations(type: ContentType, entries: Entry[]): Promise<Entry[]> {
  const relFields = type.fields.filter((f) => f.type === "relation" && f.relatesTo);
  if (relFields.length === 0) return entries;
  const targets = new Map<string, Map<string, Entry>>();
  for (const f of relFields) {
    const t = f.relatesTo!;
    if (targets.has(t)) continue;
    const m = new Map<string, Entry>();
    for (const e of await getPublishedEntries(t)) {
      m.set(e.slug, e);
      m.set(e.id, e);
    }
    targets.set(t, m);
  }
  return entries.map((e) => {
    const data = { ...e.data };
    for (const f of relFields) {
      const raw = data[f.key];
      const hit = typeof raw === "string" ? targets.get(f.relatesTo!)?.get(raw) : undefined;
      if (hit) data[f.key] = { ...hit.data, id: hit.id, slug: hit.slug, type: hit.type };
    }
    return { ...e, data };
  });
}

export async function deleteEntry(typeSlug: string, id: string): Promise<boolean> {
  if (!(await readEntry(typeSlug, id))) return false;
  const inLegacy = (await readJsonDoc<Entry[]>(entriesKey(typeSlug), [])).some((e) => e.id === id);
  // A deletion marker hides the entry while a pre-3.3 aggregate still holds it.
  if (inLegacy) await writeJsonDoc(entryKey(typeSlug, id), null);
  else await deleteJsonDoc(entryKey(typeSlug, id));
  return true;
}

// ─── 3.3 migration: aggregate → one document per entry ──
/** Moves up to `budget` entries out of pre-3.3 aggregates. Resumable: each step only writes entries that have
 *  no per-entry document yet. When an aggregate is fully moved and verified it is kept as `.pre33` (rollback
 *  copy) and removed, together with the now-redundant deletion markers. */
export async function migrateEntryAggregates(budget = 200): Promise<{ moved: number; done: boolean }> {
  const types = await getContentTypes();
  // Every type's aggregate in one read; then move one type per step (about 6 queries on D1).
  const aggregates = await readJsonDocs<Entry[] | null>(types.map((t) => entriesKey(t.slug)));
  const type = types.find((t) => aggregates.get(entriesKey(t.slug)));
  if (!type) return { moved: 0, done: true };
  const legacy = aggregates.get(entriesKey(type.slug))!;
  const valid = legacy.filter((e) => /^[\w-]{1,120}$/.test(e.id));
  const keys = valid.map((e) => entryKey(type.slug, e.id));
  const existing = await readJsonDocs<Entry | null>(keys);
  const missing = valid.filter((_, n) => existing.get(keys[n]) === undefined);
  const batch = missing.slice(0, budget);
  if (batch.length) await restoreJsonDocs(batch.map((e) => [entryKey(type.slug, e.id), e] as const));
  if (batch.length < missing.length) return { moved: batch.length, done: false };
  // Verify: every legacy entry now has its own document (or a deletion marker).
  const after = await readJsonDocs<Entry | null>(keys);
  if (keys.some((k) => after.get(k) === undefined)) return { moved: batch.length, done: false };
  await writeJsonDoc(`content-entries-${type.slug}.pre33.json`, legacy);
  await deleteJsonDoc(entriesKey(type.slug));
  await deleteJsonDocs(keys.filter((k) => after.get(k) === null));
  const more = types.some((t) => t.slug !== type.slug && aggregates.get(entriesKey(t.slug)));
  return { moved: batch.length, done: !more };
}

/** Rollback path for a downgrade below 3.3: rewrites every type's aggregate from the current entries. */
export async function exportEntriesToAggregates(): Promise<number> {
  let n = 0;
  for (const type of await getContentTypes()) {
    const entries = await readEntries(type.slug);
    await writeJsonDoc(entriesKey(type.slug), entries);
    n += entries.length;
  }
  return n;
}

/** Storage-level page of entries, newest update first (or oldest with order "asc"). Uses the record index
 *  on database storage once the 3.3 migration has moved this type's entries. */
export async function pageEntries(typeSlug: string, q: { status?: "published"; order?: "asc" | "desc"; limit?: number; cursor?: string }): Promise<{ entries: Entry[]; next?: string }> {
  const { queryRecords } = await import("@edgepress/core/record-store");
  if (await readJsonDoc<Entry[] | null>(entriesKey(typeSlug), null)) {
    // Not migrated yet: page in memory with the same cursor format.
    const { queryMetas } = await import("@edgepress/core/records");
    const all = (await readEntries(typeSlug)).filter((e) => !q.status || e.status === q.status);
    const byKey = new Map(all.map((e) => [entryKey(typeSlug, e.id), e]));
    const page = queryMetas(all.map((e) => ({ key: entryKey(typeSlug, e.id), collection: "entries", id: e.id, ref: typeSlug, at: e.updatedAt, status: e.status })), { collection: "entries", ...q });
    return { entries: page.keys.map((k) => byKey.get(k)!), next: page.next };
  }
  const page = await queryRecords<Entry>({ collection: "entries", ref: typeSlug, ...q });
  return { entries: page.items, next: page.next };
}
