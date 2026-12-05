import "server-only";
import { randomUUID } from "node:crypto";
import { atomicUpdate, readJsonDoc } from "./storage";
import type { Block, Page } from "./cms-types";
import { MAX_SECTIONS, cleanSectionName, resolveSynced, sectionContent, syncedRefs, type LibrarySection } from "@edgepress/core/sections";

/**
 * 4.0 section library store (one document). Sections are saved from the page editor, inserted on pages as a copy
 * or synced, edited through a synced block (as a working copy) and published by someone who may publish pages.
 * See @edgepress/core/sections for the model.
 */
const KEY = "section-library.json";
const fresh = () => randomUUID().replace(/-/g, "").slice(0, 10);

export async function getSections(): Promise<LibrarySection[]> {
  const list = await readJsonDoc<LibrarySection[]>(KEY, []);
  return Array.isArray(list) ? list : [];
}

type Change<R> = (list: LibrarySection[]) => { next: LibrarySection[]; result: R } | { result: R };
function change<R>(fn: Change<R>): Promise<R> {
  return atomicUpdate<LibrarySection[], R>(KEY, [], (cur) => fn(Array.isArray(cur) ? cur : []));
}

export async function createSection(input: { name: unknown; blocks: unknown; by: string }): Promise<LibrarySection | { error: string; status: number }> {
  const name = cleanSectionName(input.name);
  if (!name) return { error: "Give the section a name", status: 422 };
  const blocks = sectionContent(input.blocks, fresh);
  if (!blocks.length) return { error: "The section has no blocks", status: 422 };
  const now = new Date().toISOString();
  return change<LibrarySection | { error: string; status: number }>((list) => {
    if (list.length >= MAX_SECTIONS) return { result: { error: `The library holds up to ${MAX_SECTIONS} sections: delete one first`, status: 409 } };
    if (list.some((s) => s.name.toLowerCase() === name.toLowerCase())) return { result: { error: "A section already has this name", status: 409 } };
    const s: LibrarySection = { id: `s${fresh()}`, name, blocks, createdAt: now, updatedAt: now, updatedBy: input.by };
    return { next: [...list, s], result: s };
  });
}

export type SectionPatch = { name?: unknown; draft?: unknown; publish?: boolean; discard?: boolean };

/** Renames, saves the working copy, publishes it or drops it. */
export async function updateSection(id: string, patch: SectionPatch, by: string): Promise<LibrarySection | { error: string; status: number }> {
  const name = patch.name === undefined ? undefined : cleanSectionName(patch.name);
  if (name === "") return { error: "Give the section a name", status: 422 };
  const draft = patch.draft === undefined ? undefined : sectionContent(patch.draft);
  if (draft && !draft.length) return { error: "A section needs at least one block: delete the section instead", status: 422 };
  const now = new Date().toISOString();
  return change<LibrarySection | { error: string; status: number }>((list) => {
    const cur = list.find((s) => s.id === id);
    if (!cur) return { result: { error: "Section not found", status: 404 } };
    if (name && list.some((s) => s.id !== id && s.name.toLowerCase() === name.toLowerCase())) return { result: { error: "A section already has this name", status: 409 } };
    let next: LibrarySection = { ...cur, ...(name ? { name } : {}) };
    if (draft) next = { ...next, draft, draftAt: now, draftBy: by };
    if (patch.discard) next = { ...next, draft: undefined, draftAt: undefined, draftBy: undefined };
    if (patch.publish && next.draft) next = { ...next, blocks: next.draft, draft: undefined, draftAt: undefined, draftBy: undefined, updatedAt: now, updatedBy: by };
    if (name) next.updatedAt = now;
    return { next: list.map((s) => (s.id === id ? next : s)), result: next };
  });
}

/**
 * 4.0: AI translation of synced sections (their words live here, not on the pages). `translate` gets a section's
 * blocks and returns them with the target language filled in. As a working copy (a page's translation, published
 * with the page) or straight into what visitors see (translate the whole site, like its pages). Best effort: a
 * section that fails keeps its words. Returns how many sections were translated.
 */
export async function translateSections(ids: string[] | "all", translate: (blocks: Block[]) => Promise<Block[]>, opts: { asDraft: boolean; by: string }): Promise<number> {
  const list = (await getSections()).filter((x) => ids === "all" || ids.includes(x.id));
  let done = 0;
  for (const sec of list) {
    try {
      const source = opts.asDraft ? (sec.draft ?? sec.blocks) : sec.blocks;
      const blocks = await translate(source);
      const draft = !opts.asDraft && sec.draft ? await translate(sec.draft) : undefined;
      const now = new Date().toISOString();
      const ok = await change<boolean>((cur) => {
        const c = cur.find((x) => x.id === sec.id);
        if (!c) return { result: false };
        const next: LibrarySection = opts.asDraft
          ? { ...c, draft: blocks, draftAt: now, draftBy: opts.by }
          : { ...c, blocks, ...(draft ? { draft } : {}), updatedAt: now, updatedBy: opts.by };
        return { next: cur.map((x) => (x.id === sec.id ? next : x)), result: true };
      });
      if (ok) done++;
    } catch { /* keep this section's words, go on */ }
  }
  return done;
}

/**
 * Sections that came with a site template (the ones its pages use synced): added when the library does not have
 * them yet (same id), cleaned like the editor's, published as they are. Returns how many were added.
 */
export async function importSections(raw: unknown): Promise<number> {
  const incoming = (Array.isArray(raw) ? raw : []).slice(0, MAX_SECTIONS).flatMap((x): LibrarySection[] => {
    const o = x as Partial<LibrarySection> | null;
    if (!o || typeof o.id !== "string" || !/^s[a-z0-9]{4,20}$/.test(o.id)) return [];
    const name = cleanSectionName(o.name);
    const blocks = sectionContent(o.blocks);
    if (!name || !blocks.length) return [];
    const now = new Date().toISOString();
    return [{ id: o.id, name, blocks, createdAt: now, updatedAt: now, updatedBy: "template" }];
  });
  if (!incoming.length) return 0;
  return change<number>((list) => {
    const have = new Set(list.map((s) => s.id));
    const names = new Set(list.map((s) => s.name.toLowerCase()));
    const add: LibrarySection[] = [];
    for (const s of incoming) {
      if (have.has(s.id) || list.length + add.length >= MAX_SECTIONS) continue;
      let name = s.name;
      for (let i = 2; names.has(name.toLowerCase()); i++) name = `${s.name} (${i})`;
      names.add(name.toLowerCase());
      add.push({ ...s, name });
    }
    return add.length ? { next: [...list, ...add], result: add.length } : { result: 0 };
  });
}

export async function removeSection(id: string): Promise<LibrarySection | null> {
  return change<LibrarySection | null>((list) => {
    const cur = list.find((s) => s.id === id);
    return cur ? { next: list.filter((s) => s.id !== id), result: cur } : { result: null };
  });
}

/**
 * The page's blocks with their synced sections: attached for rendering (the editor canvas shows working copies),
 * or inline for reading the content. Reads the library only when the page uses a synced section.
 */
export async function withSections(blocks: Block[], opts: { mode: "inline" | "attach"; draft?: boolean }): Promise<Block[]> {
  if (!syncedRefs(blocks).length) return blocks;
  const byId = new Map((await getSections()).map((s) => [s.id, s]));
  return resolveSynced(blocks, (ref) => byId.get(ref), opts);
}

/** Pages with their synced sections inline (for search and descriptions). */
export async function pagesWithSections(pages: Page[]): Promise<Page[]> {
  if (!pages.some((p) => syncedRefs(p.blocks ?? []).length)) return pages;
  const byId = new Map((await getSections()).map((s) => [s.id, s]));
  return pages.map((p) => (syncedRefs(p.blocks ?? []).length ? { ...p, blocks: resolveSynced(p.blocks, (ref) => byId.get(ref), { mode: "inline" }) } : p));
}
