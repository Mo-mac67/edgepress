import { decodeDocument } from "@edgepress/core/document-crypto";
import "server-only";
import { getKV, readJsonDocsByPrefix, restoreJsonDocs } from "./storage";

/**
 * Whole-site backup/restore. Exports every stored document (pages, posts,
 * content types + entries, forms + submissions, leads, settings, theme, SEO,
 * auth config, etc.) as a single JSON file. Works in both KV (production) and
 * fs (self-host) mode. NOTE: binary media in R2 is NOT included — only the
 * media *index*; re-upload files separately if you migrate hosts.
 */

export interface BackupFile {
  version: number;
  exportedAt: string;
  storage: "kv" | "fs";
  docs: Record<string, unknown>;
  /** Added in 2.7: lets restore verify completeness before touching anything. */
  manifest?: BackupManifest;
  /** True when secret fields were replaced by REDACTED (plain downloads). */
  redacted?: boolean;
}
export interface BackupManifest { count: number; sha256: string; bytes: number; media: string[]; restorable: boolean; reason?: string }

/** Web restore limits (the restore route enforces the same values). */
export const RESTORE_MAX_BYTES = 16 * 1024 * 1024;
/** Archives are restored server-side from storage, so they are not bound by the 16 MiB upload limit. */
export const ARCHIVE_RESTORE_MAX_BYTES = 64 * 1024 * 1024;
export const RESTORE_MAX_DOCS = 50000;
export const REDACTED = "__edgepress_redacted__";
/** Property names that hold credentials or key material. Matched anywhere in any document. */
const SECRET_FIELD = /^(passwordHash|passwordReset|totp|secret|token|tokenHash|recovery|digest|keyHash|apiKey|apiKeys|keys)$|(Secret|Token|ApiKey|Key)$/;

function redactValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactValue);
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = SECRET_FIELD.test(k) && v != null && v !== "" ? REDACTED : redactValue(v);
  return out;
}
/** Put back secrets the backup redacted, taken from the document currently stored at the same path. */
function unredact(incoming: unknown, current: unknown): unknown {
  if (incoming === REDACTED) return current;
  if (Array.isArray(incoming)) {
    const cur = Array.isArray(current) ? current : [];
    return incoming.map((item, i) => {
      const id = item && typeof item === "object" ? (item as { id?: unknown }).id : undefined;
      const match = id !== undefined ? cur.find((c) => c && typeof c === "object" && (c as { id?: unknown }).id === id) : cur[i];
      return unredact(item, match);
    });
  }
  if (!incoming || typeof incoming !== "object") return incoming;
  const cur = current && typeof current === "object" && !Array.isArray(current) ? (current as Record<string, unknown>) : {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(incoming)) {
    const value = unredact(v, cur[k]);
    if (value !== undefined) out[k] = value;
  }
  return out;
}

function stableDocs(docs: Record<string, unknown>): string {
  return JSON.stringify(Object.keys(docs).sort().map((k) => [k, docs[k]]));
}
async function sha256(text: string): Promise<string> {
  const { createHash } = await import("node:crypto");
  return createHash("sha256").update(text).digest("hex");
}
function mediaKeys(docs: Record<string, unknown>): string[] {
  const found = new Set<string>();
  JSON.stringify(docs).replace(/\/api\/media\/([A-Za-z0-9._\/-]{1,300})/g, (_, key: string) => { found.add(key); return ""; });
  return [...found].sort();
}
async function withManifest(file: BackupFile): Promise<BackupFile> {
  const canonical = stableDocs(file.docs);
  const bytes = new TextEncoder().encode(JSON.stringify(file)).length;
  const count = Object.keys(file.docs).length;
  const reason = count > RESTORE_MAX_DOCS ? `More than ${RESTORE_MAX_DOCS} documents` : bytes > RESTORE_MAX_BYTES ? `Larger than ${RESTORE_MAX_BYTES / 1048576} MiB` : undefined;
  return { ...file, manifest: { count, sha256: await sha256(canonical), bytes, media: mediaKeys(file.docs), restorable: !reason, ...(reason ? { reason: reason + ": restore it from its server archive (Backup, Restore from archive)" } : {}) } };
}
/** Plain download: every credential replaced by a marker. Safe to store; restoring keeps the target's secrets. */
export async function exportRedacted(): Promise<BackupFile> {
  const full = await exportAll();
  const docs: Record<string, unknown> = Object.create(null);
  for (const [k, v] of Object.entries(full.docs)) docs[k] = redactValue(v);
  return withManifest({ ...full, docs, redacted: true });
}
/** Complete export including secrets. Only ever leaves the server inside sealBackup(). */
export async function exportFull(): Promise<BackupFile> {
  return withManifest(await exportAll());
}

export async function exportAll(): Promise<BackupFile> {
  const kv = await getKV();
  const docs: Record<string, unknown> = Object.create(null);

  if (kv?.scan) {
    for (const { key, value } of await readJsonDocsByPrefix<unknown>("")) docs[key] = value;
  } else if (kv) {
    let cursor: string | undefined;
    do {
      const res = await kv.list({ cursor });
      for (const k of res.keys) {
        const v = await kv.get(k.name);
        if (v == null) continue;
        try {
          docs[k.name] = JSON.parse(v);
        } catch {
          docs[k.name] = v;
        }
        docs[k.name]=decodeDocument(k.name,docs[k.name]);
      }
      cursor = res.list_complete ? undefined : res.cursor;
    } while (cursor);
  } else {
    const path = (await import("node:path")).default;
    const { readdir, readFile } = await import("node:fs/promises");
    const dir = process.env.DATA_DIR || path.join(process.cwd(), "data");
    let files: string[] = [];
    try {
      files = (await readdir(dir, { withFileTypes: true })).filter((entry) => entry.isFile() && entry.name.endsWith(".json")).map((entry) => entry.name);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    for (const file of files) {
      const value: unknown = JSON.parse(await readFile(path.join(dir, file), "utf8"));
      docs[file] = decodeDocument(file, value);
    }
  }

  return { version: 1, exportedAt: new Date().toISOString(), storage: kv ? "kv" : "fs", docs };
}

/** Restore documents from a backup. Overwrites matching keys; leaves others. */
export async function importAll(backup: unknown): Promise<{ restored: number }> {
  const candidate = backup as Partial<BackupFile> | null;
  if (!candidate || candidate.version !== 1 || !candidate.docs || typeof candidate.docs !== "object" || Array.isArray(candidate.docs)) {
    throw new Error("Invalid backup file");
  }

  const documents = Object.entries(candidate.docs);
  if (documents.length > RESTORE_MAX_DOCS) throw new Error("Backup contains too many documents");
  for (const [key] of documents) {
    if (!/^[a-z0-9_][a-z0-9_.-]{0,249}$/i.test(key) || key === "__proto__" || key === "constructor" || key === "prototype") {
      throw new Error("Backup contains an invalid document key");
    }
  }
  if (candidate.manifest) {
    if (candidate.manifest.count !== documents.length) throw new Error("Backup is incomplete: document count does not match its manifest");
    if (candidate.manifest.sha256 !== await sha256(stableDocs(candidate.docs as Record<string, unknown>))) throw new Error("Backup is corrupted: checksum mismatch");
  }
  let restore = documents;
  if (candidate.redacted) {
    const { readJsonDoc } = await import("./storage");
    restore = await Promise.all(documents.map(async ([key, value]) => [key, unredact(value, await readJsonDoc<unknown>(key, undefined))] as [string, unknown]));
  }
  await restoreJsonDocs(restore, { index: false });
  // The documents changed wholesale: rebuild the record index (queries scan until it is verified again).
  const { resetAllIndexes } = await import("@edgepress/core/record-store");
  await resetAllIndexes().catch(() => {});
  // An older backup may bring back pre-3.3 aggregates: let the background migration look again.
  const { resetRecordMigrations } = await import("./records-migrate");
  await resetRecordMigrations().catch(() => {});
  const { rebuildBookingClaims } = await import("./booking-store");
  await rebuildBookingClaims().catch(() => 0);
  return { restored: documents.length };
}
