/**
 * Large documents on D1. A D1 row holds at most 2,000,000 bytes, and some documents can grow past that (the
 * pages list of a site with many imported HTML pages, a big blog). A document whose stored text is too large
 * is written as numbered pieces plus a small manifest at its own key, in the same transaction; readers put it
 * back together. Every other document is stored exactly as before.
 */
export const CHUNK_PREFIX = "__chunk.";
const MAX_ROW_BYTES = 1_900_000;
/** Characters per piece: even at 3 UTF-8 bytes per character (worst case for text) a piece stays under 2 MB. */
const PIECE_CHARS = 600_000;

export type ChunkManifest = { v: string; n: number };
export const isChunkKey = (key: string) => key.startsWith(CHUNK_PREFIX);
export const chunkPrefix = (key: string, version?: string) => `${CHUNK_PREFIX}${key}~${version ? `${version}~` : ""}`;
export const chunkKey = (key: string, version: string, i: number) => `${chunkPrefix(key, version)}${String(i).padStart(4, "0")}`;

export function needsChunks(value: string): boolean {
  return value.length > MAX_ROW_BYTES / 3 && new TextEncoder().encode(value).length > MAX_ROW_BYTES;
}

/** The manifest stored at the document's key, or null when the stored text is the document itself. */
export function manifestOf(raw: string | null): ChunkManifest | null {
  if (!raw || !raw.startsWith('{"_edgepressChunks"')) return null;
  try {
    const m = (JSON.parse(raw) as { _edgepressChunks?: ChunkManifest })._edgepressChunks;
    return m && typeof m.v === "string" && Number.isInteger(m.n) && m.n > 0 ? m : null;
  } catch {
    return null;
  }
}

/** Splits `value` into pieces (never inside a surrogate pair) and the manifest that names them. */
export function splitValue(key: string, value: string, version = randomVersion()): { manifest: string; parts: [string, string][] } {
  const parts: [string, string][] = [];
  for (let i = 0, n = 0; i < value.length; n++) {
    let end = Math.min(value.length, i + PIECE_CHARS);
    const code = value.charCodeAt(end - 1);
    if (end < value.length && code >= 0xd800 && code <= 0xdbff) end--; // keep surrogate pairs whole
    parts.push([chunkKey(key, version, n), value.slice(i, end)]);
    i = end;
  }
  return { manifest: JSON.stringify({ _edgepressChunks: { v: version, n: parts.length } }), parts };
}

function randomVersion(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
