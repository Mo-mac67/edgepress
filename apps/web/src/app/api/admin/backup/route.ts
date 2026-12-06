import { randomUUID } from "node:crypto";
import { bearer, safeEqual, sealBackup, openBackup } from "@/lib/security";
import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { ARCHIVE_RESTORE_MAX_BYTES, exportFull, exportRedacted, importAll, RESTORE_MAX_BYTES, RESTORE_MAX_DOCS } from "@/lib/backup";
import { purgeMedia } from "@/lib/forms-store";
import { requireReauth } from "@/lib/reauth";
import { deleteMediaBlob, getMediaBlob, listMediaKeys, putMedia } from "@/lib/media-r2";
import { readBoundedBody, RequestBodyTooLarge } from "@/lib/request-body";
import { sandboxBlocks, sandboxReason } from "@/lib/sandbox";

export const dynamic = "force-dynamic";

async function ownerOnly() {
  return (await getRole()) === "super";
}

/** Scheduler credentials are accepted via Authorization only. */
function tokenOk(request: Request): boolean {
  const expected = process.env.EDGEPRESS_BACKUP_TOKEN;
  if (!expected) return false;
  const got = bearer(request);
  return safeEqual(got, expected);
}

function wantsArchive(request: Request): boolean {
  return new URL(request.url).searchParams.get("archive") === "1";
}

const ARCHIVE_PREFIX = "backups/edgepress-";
const OVERSIZE_PREFIX = "backups/oversize/edgepress-";

/** Keep the newest EDGEPRESS_BACKUP_KEEP verified archives (default 7). Names start with an ISO timestamp, so
 *  they sort. Called only after a new archive was written AND read back intact, so a bad backup never pushes
 *  a good one out of retention. Oversize archives live under another prefix and are never counted. */
async function pruneArchives(): Promise<void> {
  const keep = Math.max(1, Math.min(365, Number(process.env.EDGEPRESS_BACKUP_KEEP) || 7));
  const archives = (await listMediaKeys(ARCHIVE_PREFIX)).sort();
  for (const key of archives.slice(0, Math.max(0, archives.length - keep))) await deleteMediaBlob(key);
}

async function digest(bytes: Uint8Array): Promise<string> {
  const { createHash } = await import("node:crypto");
  return createHash("sha256").update(bytes).digest("hex");
}

async function createArchive(owner: boolean) {
  await purgeMedia([]).catch(() => {}); // nightly: finish any queued file deletions
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  try {
    const backup = await exportFull();
    const manifest = backup.manifest!;
    const bytes = new TextEncoder().encode(JSON.stringify(sealBackup(backup)));
    // Restorability is judged on the FINAL sealed file, not the plaintext before encryption.
    const restorable = manifest.count <= RESTORE_MAX_DOCS && bytes.length <= ARCHIVE_RESTORE_MAX_BYTES;
    const key = (restorable ? ARCHIVE_PREFIX : OVERSIZE_PREFIX) + stamp + "-" + randomUUID() + ".json";
    await putMedia(key, bytes, "application/json");
    const back = await getMediaBlob(key);
    if (!back || (await digest(back.bytes)) !== (await digest(bytes))) {
      return NextResponse.json({ ok: false, error: "Archive could not be verified after writing; older archives were kept." }, { status: 500 });
    }
    await logAudit({ action: "backup_archive", role: owner ? "super" : null, detail: key });
    if (!restorable) {
      const why = manifest.count > RESTORE_MAX_DOCS ? `More than ${RESTORE_MAX_DOCS} documents` : `Larger than ${ARCHIVE_RESTORE_MAX_BYTES / 1048576} MiB after encryption`;
      return NextResponse.json({ ok: false, archivedTo: key, docs: manifest.count, bytes: bytes.length, error: why + "; older verified archives were kept." }, { status: 507 });
    }
    await pruneArchives().catch((e) => console.error("[edgepress] backup retention failed:", e instanceof Error ? e.message : e));
    return NextResponse.json({ ok: true, archivedTo: key, docs: manifest.count, bytes: bytes.length, sha256: manifest.sha256, media: manifest.media.length });
  } catch {
    return NextResponse.json({ error: "Archive could not be completed" }, { status: 500 });
  }
}

/** Restore from a stored archive (owner only). Read server-side, so the 16 MiB upload limit does not apply. */
async function restoreArchive(key: string) {
  if (!key.startsWith(ARCHIVE_PREFIX) || key.includes("..") || !/^[\w./-]{1,300}$/.test(key)) {
    return NextResponse.json({ error: "Unknown archive" }, { status: 400 });
  }
  const blob = await getMediaBlob(key);
  if (!blob) return NextResponse.json({ error: "Archive not found" }, { status: 404 });
  if (blob.bytes.length > ARCHIVE_RESTORE_MAX_BYTES) return NextResponse.json({ error: "Archive is too large to restore" }, { status: 413 });
  try {
    const { restored } = await importAll(openBackup(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(blob.bytes))));
    await logAudit({ action: "backup_restore", role: "super", detail: `${restored} docs from ${key}` });
    return NextResponse.json({ ok: true, restored });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Restore failed" }, { status: 422 });
  }
}

/** Owner-only document export. Scheduled archives are written only via POST. */
export async function GET(request: Request) {
  if (wantsArchive(request)) {
    return NextResponse.json({ error: "Use POST to create an archive" }, { status: 405, headers: { Allow: "POST" } });
  }
  if (!(await ownerOnly())) return NextResponse.json({ error: "Owner only" }, { status: 403 });
  if (new URL(request.url).searchParams.get("archives") === "1") {
    const keys = (await listMediaKeys(ARCHIVE_PREFIX)).sort().reverse();
    return NextResponse.json({ archives: keys }, { headers: { "Cache-Control": "no-store" } });
  }
  try {
    // Default download has every credential redacted and (4.1) no customer data; ?people=1 adds customer data;
    // ?full=1 has everything, but only encrypted.
    const q = new URL(request.url).searchParams;
    const full = q.get("full") === "1";
    const people = q.get("people") === "1";
    const backup = full ? await exportFull() : await exportRedacted({ people });
    await logAudit({ action: full ? "backup_export_full" : people ? "backup_export_people" : "backup_export", role: "super", detail: backup.manifest!.count + " docs" });
    const body = full ? sealBackup(backup) : backup;
    const text = JSON.stringify(body, null, 2);
    // Upload restore accepts up to RESTORE_MAX_BYTES: judge the FINAL file the owner downloads.
    const restorable = backup.manifest!.count <= RESTORE_MAX_DOCS && new TextEncoder().encode(text).length <= RESTORE_MAX_BYTES;
    return new NextResponse(text, {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "private, no-store",
        "X-Edgepress-Backup-Restorable": String(restorable),
        "Content-Disposition": "attachment; filename=\"edgepress-backup-" + (full ? "full-encrypted-" : people ? "with-customer-data-" : "") + new Date().toISOString().slice(0, 10) + ".json\"",
      },
    });
  } catch {
    return NextResponse.json({ error: "Backup could not be completed" }, { status: 500 });
  }
}

/** Restore from an uploaded backup (overwrites matching documents). */
export async function POST(request: Request) {
  const owner = await ownerOnly();
  if (wantsArchive(request)) {
    if (!owner && !tokenOk(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    return createArchive(owner);
  }
  if (!owner) return NextResponse.json({ error: "Owner only" }, { status: 403 });
  // Downloading a backup of the demo is fine; uploading one over it is not —
  // that's how a visitor would replace the sandbox with arbitrary content.
  if (sandboxBlocks("restore-backup")) {
    return NextResponse.json({ error: sandboxReason("restore-backup") }, { status: 403 });
  }
  // Every restore overwrites site data: it needs a fresh owner confirmation.
  const denied = await requireReauth(request);
  if (denied) return denied;
  const fromArchive = new URL(request.url).searchParams.get("restoreArchive");
  if (fromArchive) return restoreArchive(fromArchive);
  let body: unknown;
  try {
    const bytes = await readBoundedBody(request, 16 * 1024 * 1024);
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (error) {
    if (error instanceof RequestBodyTooLarge) {
      return NextResponse.json({ error: "Backup exceeds the 16 MiB web restore limit" }, { status: 413 });
    }
    return NextResponse.json({ error: "Invalid backup JSON" }, { status: 400 });
  }
  try {
    const { restored } = await importAll(openBackup(body));
    await logAudit({ action: "backup_restore", role: "super", detail: `${restored} docs` });
    return NextResponse.json({ ok: true, restored });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Restore failed" }, { status: 422 });
  }
}
