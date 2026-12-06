import "server-only";
import { createHash } from "node:crypto";
import { disableTotp, getAdminPath, getOwnerUsername, logoutEverywhere, setAdminPassword } from "./admin-auth";
import { atomicUpdate, readJsonDoc, writeJsonDoc } from "./storage";
import { safeEqual } from "./security";

/**
 * 4.1.1: the owner's password when it is forgotten. Proof of ownership is the site's Cloudflare account: the toolkit
 * ("Reset an owner password") sets the Worker secret EDGEPRESS_OWNER_RESET = "<expiry, unix seconds>.<sha256 of a
 * one-time token>" and opens /<lang>/admin/reset#token=… in the owner's browser. The token never reaches the server
 * in a URL (it is in the fragment) and is stored only as a hash. It works once, for at most 60 minutes; using it sets
 * a new password, can turn two-factor sign-in off, and signs every session out. The toolkit then removes the secret.
 */
const USED_KEY = "owner-reset-used.json";
const MAX_MINUTES = 60;

type Active = { hash: string; exp: number };
function configured(now = Date.now()): Active | null {
  const m = /^(\d{9,11})\.([a-f0-9]{64})$/.exec((process.env.EDGEPRESS_OWNER_RESET ?? "").trim());
  if (!m) return null;
  const exp = Number(m[1]) * 1000;
  if (exp <= now || exp > now + MAX_MINUTES * 60_000 + 60_000) return null;
  return { hash: m[2], exp };
}
async function used(hash: string): Promise<boolean> {
  return (await readJsonDoc<string[]>(USED_KEY, [])).includes(hash);
}
/** Marks the token used; false if it already was. Atomic where storage can do it (D1, files); on Workers KV
 *  (sites from 2.x) a read then a write. */
async function claim(hash: string): Promise<boolean> {
  const step = (list: string[]) => (list.includes(hash) ? { result: false } : { next: [...list, hash].slice(-20), result: true });
  try { return await atomicUpdate<string[], boolean>(USED_KEY, [], step); }
  catch {
    const list = await readJsonDoc<string[]>(USED_KEY, []);
    if (list.includes(hash)) return false;
    await writeJsonDoc(USED_KEY, [...list, hash].slice(-20));
    return true;
  }
}

/** Whether a reset is open now (the toolkit waits for this after setting the secret). */
export async function ownerResetOpen(): Promise<boolean> {
  const a = configured();
  return !!a && !(await used(a.hash));
}

export type ResetResult = { ok: true; username: string; adminPath: string } | { ok: false; error: string; status: number };
export async function resetOwnerPassword(input: { token?: unknown; password?: unknown; disable2fa?: unknown }): Promise<ResetResult> {
  const a = configured();
  if (!a) return { ok: false, error: "No password reset is open for this site. Start one from the EdgePress toolkit.", status: 404 };
  const token = String(input.token ?? "");
  if (!/^[\w-]{32,128}$/.test(token) || !safeEqual(createHash("sha256").update(token).digest("hex"), a.hash)) return { ok: false, error: "This reset link is not valid.", status: 403 };
  const password = String(input.password ?? "");
  if (password.length < 12 || password.length > 1024) return { ok: false, error: "Use at least 12 characters.", status: 422 };
  // Once only: the first request to claim the token wins, on any server instance.
  if (!(await claim(a.hash))) return { ok: false, error: "This reset link was already used.", status: 409 };
  await setAdminPassword(password);
  if (input.disable2fa === true) await disableTotp();
  await logoutEverywhere();
  return { ok: true, username: await getOwnerUsername(), adminPath: await getAdminPath() };
}
