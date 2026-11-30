import { pbkdf2 as nodePbkdf2, randomBytes, timingSafeEqual, createHash } from "node:crypto";

/**
 * Password hashing for owner, team and site-user accounts.
 * - Async PBKDF2-SHA256 (WebCrypto; never blocks the event loop).
 * - Format: pbkdf2-sha256$<iterations>$<saltHex>$<hashHex>
 * - Verifies the 2.3-2.6 format (pbkdf2$<salt>$<digest>, 600k) and pre-2.3 SHA-256 and reports needsRehash.
 * - A semaphore caps concurrent derivations so a login flood cannot starve the server.
 */
const FORMAT = "pbkdf2-sha256";
const WORKERS_MAX_ITERATIONS = 100_000; // WebCrypto PBKDF2 ceiling on Cloudflare Workers
const DUMMY_SALT = Buffer.from("edgepress-dummy-salt-0123456789ab");

export function legacyHashSecrets(): string[] {
  return [process.env.EDGEPRESS_LEGACY_ADMIN_SECRET, process.env.ADMIN_SECRET, "dev-secret-change-me"].filter((x): x is string => !!x);
}
export function isWorkersRuntime(): boolean {
  return typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";
}
/** EDGEPRESS_PBKDF2_ITERATIONS overrides; default 600k on Node, 100k on Workers. */
export function pbkdf2Iterations(): number {
  const configured = Number(process.env.EDGEPRESS_PBKDF2_ITERATIONS);
  if (Number.isInteger(configured) && configured >= 10_000 && configured <= 2_000_000) return configured;
  return isWorkersRuntime() ? WORKERS_MAX_ITERATIONS : 600_000;
}

let active = 0;
const waiters: Array<() => void> = [];
const limit = () => Math.max(1, Math.floor(Number(process.env.EDGEPRESS_HASH_CONCURRENCY)) || 4);
async function acquire(): Promise<void> {
  if (active < limit()) { active++; return; }
  await new Promise<void>((resolve) => waiters.push(resolve));
}
function release(): void {
  const next = waiters.shift();
  if (next) next(); else active--;
}

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<Buffer> {
  await acquire();
  try {
    try {
      const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
      return Buffer.from(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new Uint8Array(salt), iterations }, key, 256));
    } catch (error) {
      if (iterations <= WORKERS_MAX_ITERATIONS) throw error;
      return await new Promise<Buffer>((resolve, reject) =>
        nodePbkdf2(password, salt, iterations, 32, "sha256", (e, k) => (e ? reject(e) : resolve(k))));
    }
  } finally {
    release();
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const iterations = pbkdf2Iterations();
  return `${FORMAT}$${iterations}$${salt.toString("hex")}$${(await derive(password, salt, iterations)).toString("hex")}`;
}

export type PasswordCheck = { ok: boolean; needsRehash: boolean };
const FAIL: PasswordCheck = { ok: false, needsRehash: false };
function equalHex(expectedHex: string, actual: Buffer): boolean {
  if (!/^[a-f0-9]+$/i.test(expectedHex) || expectedHex.length !== actual.length * 2) return false;
  return timingSafeEqual(Buffer.from(expectedHex, "hex"), actual);
}

export async function verifyPassword(password: string, stored: string, legacySecrets: string[] = []): Promise<PasswordCheck> {
  if (typeof stored !== "string" || !password || password.length > 1024) return FAIL;
  const parts = stored.split("$");
  if (parts[0] === FORMAT && parts.length === 4) {
    const iterations = Number(parts[1]);
    if (!Number.isInteger(iterations) || iterations < 1_000 || iterations > 5_000_000 || !/^[a-f0-9]{16,}$/i.test(parts[2])) return FAIL;
    const derived = await derive(password, Buffer.from(parts[2], "hex"), iterations);
    return equalHex(parts[3], derived) ? { ok: true, needsRehash: iterations < pbkdf2Iterations() } : FAIL;
  }
  if (parts[0] === "pbkdf2" && parts.length === 3) {
    const derived = await derive(password, Buffer.from(parts[1]), 600_000);
    return equalHex(parts[2], derived) ? { ok: true, needsRehash: true } : FAIL;
  }
  if (/^[a-f0-9]{64}$/i.test(stored)) {
    for (const secret of legacySecrets) {
      if (equalHex(stored, createHash("sha256").update(password + secret).digest())) return { ok: true, needsRehash: true };
    }
  }
  return FAIL;
}

/** Same work as a real verification, so unknown usernames are not revealed by timing. */
export async function dummyVerify(password: string): Promise<void> {
  await derive(password || "-", DUMMY_SALT, pbkdf2Iterations());
}
