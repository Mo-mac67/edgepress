import { secretRing } from "@edgepress/core/document-crypto";
import { createHash, timingSafeEqual, randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
const developmentSecret = randomBytes(32).toString("hex");
export function appSecret(): string {
  const value = process.env.ADMIN_SECRET;
  if (value && value.length >= 32 && !["dev-secret-change-me", "edgepress-dev", "change-me-to-a-long-random-string"].includes(value)) return value;
  if (process.env.NODE_ENV === "production") throw new Error("Set ADMIN_SECRET to a stable random secret of at least 32 characters");
  return developmentSecret;
}
export function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());
}
export function bearer(req: Request): string { return /^Bearer (.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1] ?? ""; }
export function safeJson(value: unknown): string { return JSON.stringify(value).replace(/</g, "\\u003c"); }

/** Encrypted archives. Format v2 carries a key id; EDGEPRESS_BACKUP_SECRET or any data-key-ring secret can open
 *  them, so rotating ADMIN_SECRET never makes older archives unreadable. v1 archives still open. */
function backupKeys(): Buffer[] {
  const ring = secretRing(process.env.EDGEPRESS_BACKUP_SECRET);
  if (!ring.length) ring.push(appSecret());
  return ring.map((secret) => createHash("sha256").update("edgepress:archive:" + secret).digest());
}
const kidOf = (key: Buffer) => createHash("sha256").update(key).digest("hex").slice(0, 8);
export function sealBackup(value: unknown): object {
  const key = backupKeys()[0], iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return { format: "edgepress-encrypted-backup-v2", kid: kidOf(key), iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), ciphertext: ciphertext.toString("base64") };
}
export function openBackup(value: unknown): unknown {
  const v = value as { format?: string; kid?: string; iv?: string; tag?: string; ciphertext?: string };
  if (v?.format !== "edgepress-encrypted-backup-v1" && v?.format !== "edgepress-encrypted-backup-v2") return value;
  if (!v.iv || !v.tag || !v.ciphertext) throw new Error("Invalid encrypted backup");
  const keys = backupKeys();
  const ordered = v.kid ? [...keys.filter((k) => kidOf(k) === v.kid), ...keys.filter((k) => kidOf(k) !== v.kid)] : keys;
  for (const key of ordered) {
    try {
      const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(v.iv, "base64"));
      decipher.setAuthTag(Buffer.from(v.tag, "base64"));
      return JSON.parse(Buffer.concat([decipher.update(Buffer.from(v.ciphertext, "base64")), decipher.final()]).toString("utf8"));
    } catch { /* next key */ }
  }
  throw new Error("Encrypted backup cannot be opened with the configured secrets");
}
