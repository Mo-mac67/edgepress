import { createHash, createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
const privateDocs=new Set(["admin-config.json","payments-unmatched.json","admin-users.json","cms-ai.json","payments.json","orders.json","orders-paid-v2.json","leads.json","bookings.json","bookings-v23.json","bids.json","tenders.json","audit.json","cms-mcp.json","console-sites.json","webhooks.json","sandbox-snapshot.json","users.json","user-resets.json","newsletter-consent.json","content-api-keys.json","newsletter-campaigns.json","webhook-deliveries.json","integrations.json","giftcards.json","reviews.json","sms-optout.json"]);
const isPrivateDocument = (name: string) => privateDocs.has(name) || /^(?:cloudflare-|order-item-|order-paid-v3-|lead-item-|booking-item-|form-submissions-|form-sub-|review-item-|giftcard-item-|giftcard-session-|sms-log)/.test(name);
type Envelope = { _edgepressEncrypted: 1 | 2; kid?: string; iv: string; tag: string; data: string };

/**
 * Key ring for private documents, newest first. The first key encrypts; every key decrypts, so secrets can be
 * rotated without losing data:
 *   EDGEPRESS_DATA_KEYS="new-secret,old-secret"  (or EDGEPRESS_DATA_KEY), then ADMIN_SECRET and
 *   EDGEPRESS_PREVIOUS_ADMIN_SECRET as fallbacks for data written by older releases.
 */
export function secretRing(...extra: Array<string | undefined>): string[] {
  const listed = (process.env.EDGEPRESS_DATA_KEYS ?? "").split(",").map((x) => x.trim().replace(/^[a-z0-9_-]{1,16}:/i, ""));
  const all = [...extra, ...listed, process.env.EDGEPRESS_DATA_KEY, process.env.ADMIN_SECRET, process.env.EDGEPRESS_PREVIOUS_ADMIN_SECRET];
  return [...new Set(all.filter((x): x is string => !!x && x.trim().length >= 32))];
}
const derive = (secret: string) => createHash("sha256").update("edgepress:documents:v1:" + secret).digest();
const keyId = (key: Buffer) => createHash("sha256").update(key).digest("hex").slice(0, 8);

/** The current write key. An explicit key that is too short, or no key in production, is a hard error. */
function writeSecret(): string | null {
  const explicit = process.env.EDGEPRESS_DATA_KEYS ?? process.env.EDGEPRESS_DATA_KEY;
  const secret = secretRing()[0];
  const explicitTooShort = explicit !== undefined && !secretRing().some((s) => explicit.includes(s));
  if (!secret || explicitTooShort) {
    if (explicit !== undefined || process.env.NODE_ENV === "production") {
      throw new Error("Private documents require a data key or admin secret of at least 32 characters");
    }
    return null;
  }
  return secret;
}

export function encodeDocument(name: string, value: unknown): unknown {
  if (!isPrivateDocument(name)) return value;
  const secret = writeSecret();
  if (!secret) return value;
  const key = derive(secret), iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(name));
  const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return { _edgepressEncrypted: 2, kid: keyId(key), iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64") } satisfies Envelope;
}

export function decodeDocument(name: string, value: unknown): unknown {
  if (!isPrivateDocument(name) || !value || typeof value !== "object" || !("_edgepressEncrypted" in value)) return value;
  const e = value as Envelope;
  if (e._edgepressEncrypted !== 1 && e._edgepressEncrypted !== 2) return value;
  const keys = secretRing().map(derive);
  if (!keys.length) throw Error("Encrypted data requires EDGEPRESS_DATA_KEY(S) or the ADMIN_SECRET it was written with");
  const ordered = e.kid ? [...keys.filter((k) => keyId(k) === e.kid), ...keys.filter((k) => keyId(k) !== e.kid)] : keys;
  for (const key of ordered) {
    try {
      const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(e.iv, "base64"));
      decipher.setAAD(Buffer.from(name));
      decipher.setAuthTag(Buffer.from(e.tag, "base64"));
      return JSON.parse(Buffer.concat([decipher.update(Buffer.from(e.data, "base64")), decipher.final()]).toString("utf8"));
    } catch { /* try the next key in the ring */ }
  }
  throw Error(`Cannot decrypt ${name}: none of the configured keys match (set EDGEPRESS_DATA_KEYS or EDGEPRESS_PREVIOUS_ADMIN_SECRET)`);
}
