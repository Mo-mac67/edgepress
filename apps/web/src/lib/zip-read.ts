/**
 * A small ZIP reader for template imports, for the browser and the server alike (stored and deflate entries,
 * inflated with the platform's DecompressionStream). Hard limits keep a hostile archive (a zip bomb, thousands
 * of entries, paths like ../../x) from doing harm: sizes are checked against the archive's own numbers and
 * again while inflating.
 */
export type ZipLimits = { maxEntries: number; maxFileBytes: number; maxTotalBytes: number };
export const DEFAULT_ZIP_LIMITS: ZipLimits = { maxEntries: 2000, maxFileBytes: 15 * 1024 * 1024, maxTotalBytes: 80 * 1024 * 1024 };

export class ZipError extends Error {}

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000;

/** A safe relative path ("css/site.css"), or null for anything that could escape the archive. */
export function cleanZipPath(name: string): string | null {
  const parts = name.replace(/\\/g, "/").split("/").filter((p) => p !== "" && p !== ".");
  if (!parts.length || parts.some((p) => p === ".." || p.includes("\0") || /^[a-z]:$/i.test(p))) return null;
  return parts.join("/");
}

async function inflate(data: Uint8Array, expected: number, max: number): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > expected || size > max) { await reader.cancel().catch(() => {}); throw new ZipError("A file in the archive is larger than it claims"); }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out;
}

/** Reads every file of a ZIP archive into memory (folders are skipped). */
export async function readZip(bytes: Uint8Array, limits: ZipLimits = DEFAULT_ZIP_LIMITS): Promise<Map<string, Uint8Array>> {
  // End of central directory: in the last 64 KiB + 22 bytes.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
    if (u32(bytes, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new ZipError("Not a ZIP file");
  const count = u16(bytes, eocd + 10);
  const cdOffset = u32(bytes, eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) throw new ZipError("ZIP64 archives are not supported: save it as a normal ZIP");
  if (count > limits.maxEntries) throw new ZipError(`The archive has ${count} entries; the limit is ${limits.maxEntries}`);

  const files = new Map<string, Uint8Array>();
  let total = 0;
  let p = cdOffset;
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.length || u32(bytes, p) !== 0x02014b50) throw new ZipError("The archive is damaged");
    const flags = u16(bytes, p + 8);
    const method = u16(bytes, p + 10);
    const compressed = u32(bytes, p + 20);
    const size = u32(bytes, p + 24);
    const nameLen = u16(bytes, p + 28);
    const extraLen = u16(bytes, p + 30);
    const commentLen = u16(bytes, p + 32);
    const local = u32(bytes, p + 42);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/")) continue;
    const path = cleanZipPath(name);
    if (!path) continue; // never written outside the archive's own folder
    if (flags & 1) throw new ZipError("The archive is password-protected");
    if (size > limits.maxFileBytes) throw new ZipError(`${path} is larger than ${limits.maxFileBytes / 1048576} MB`);
    total += size;
    if (total > limits.maxTotalBytes) throw new ZipError(`The archive unpacks to more than ${limits.maxTotalBytes / 1048576} MB`);
    if (local + 30 > bytes.length || u32(bytes, local) !== 0x04034b50) throw new ZipError("The archive is damaged");
    const start = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28);
    const data = bytes.subarray(start, start + compressed);
    if (data.length !== compressed) throw new ZipError("The archive is damaged");
    if (method === 0) {
      if (compressed !== size) throw new ZipError("The archive is damaged");
      files.set(path, data);
    } else if (method === 8) {
      files.set(path, await inflate(data, size, limits.maxFileBytes));
    } else {
      throw new ZipError(`${path} uses a compression method this importer does not read; save the archive as a normal ZIP`);
    }
  }
  return files;
}
