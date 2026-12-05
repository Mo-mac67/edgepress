import { appSecret, safeEqual } from "./security";
import "server-only";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { dummyVerify, hashPassword as kdfHash, legacyHashSecrets, verifyPassword as kdfVerify } from "./password";
import { cookies } from "next/headers";
import { atomicUpdate, readJsonDoc } from "./storage";
import { trustedSiteOrigin } from "./site-origin";

/**
 * Site user accounts (clients + service providers) for the project
 * marketplace. File/KV-backed like every other store — free, no external
 * services. Separate from the admin auth in admin-auth.ts.
 *
 * Optional feature module — enable it if your site needs public end-user
 * accounts (e.g. a marketplace) alongside the admin auth.
 */
export type UserRole = "customer" | "business";

export interface BusinessProfile {
  company: string;
  trade: string;
  regions: string[];
  verified: boolean;
}

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  business?: BusinessProfile;
  createdAt: string;
}

type PasswordReset = { hash: string; expiresAt: number };
type StoredUser = User & {
  passwordHash: string;
  // undefined identifies an account still eligible for a pre-2.5 reset link.
  passwordReset?: PasswordReset | null;
};

const FILE = "users.json";
const RESETS_FILE = "user-resets.json";
const COOKIE = "ep_site_session";
const RESET_TTL_MS = 24 * 60 * 60 * 1000; // 24h

function secret(): string {
  return appSecret();
}
function hash(s: string): string {
  return createHash("sha256").update(s + secret()).digest("hex");
}

async function readAll(): Promise<StoredUser[]> {
  return readJsonDoc<StoredUser[]>(FILE, []);
}

function toPublic(u: StoredUser): User {
  return { id: u.id, email: u.email, name: u.name, role: u.role, business: u.business, createdAt: u.createdAt };
}

/** Session token is tied to the password hash, so changing it invalidates sessions. */
function sessionToken(u: StoredUser, exp: number): string {
  const payload=`${u.id}.${exp}`; return `${payload}.${createHmac("sha256",secret()).update(payload+":"+u.passwordHash).digest("hex")}`;
}
const passwordHash = (password: string): Promise<string> => kdfHash(password);
const checkPassword = (password: string, stored: string) => kdfVerify(password, stored, legacyHashSecrets());

function validPassword(password: string): boolean {
  return password.length >= 12 && password.length <= 1024;
}

export async function registerUser(input: {
  name: string;
  email: string;
  password: string;
  role: UserRole;
  company?: string;
  trade?: string;
  regions?: string[];
}): Promise<{ user?: User; error?: "exists" | "invalid" }> {
  const name = input.name.trim().slice(0, 80);
  const email = input.email.trim().toLowerCase();
  if (!name || !/^\S+@\S+\.\S+$/.test(email) || !validPassword(input.password)) {
    return { error: "invalid" };
  }
  if (input.role === "business" && !input.company?.trim()) {
    return { error: "invalid" };
  }

  const user: StoredUser = {
    id: randomUUID(),
    email,
    name,
    role: input.role,
    passwordHash: await passwordHash(input.password),
    passwordReset: null,
    createdAt: new Date().toISOString(),
    ...(input.role === "business"
      ? {
          business: {
            company: (input.company ?? "").trim().slice(0, 100),
            trade: (input.trade ?? "general").trim().slice(0, 60),
            regions: (input.regions ?? []).map(String).slice(0, 20),
            verified: false,
          },
        }
      : {}),
  };
  const created = await atomicUpdate<StoredUser[],boolean>(FILE,[],users=>users.some(u=>u.email===email)?{next:users,result:false}:{next:[...users,user],result:true});
  return created ? { user: toPublic(user) } : { error: "exists" };
}

export async function loginUser(email: string, password: string): Promise<User | null> {
  if (!password || password.length > 1024) return null;
  const users = await readAll();
  const u = users.find((x) => x.email === email.trim().toLowerCase());
  if (!u) { await dummyVerify(password); return null; }
  const checked = await checkPassword(password, u.passwordHash);
  if (!checked.ok) return null;
  let signedIn = u;
  if (checked.needsRehash && process.env.EDGEPRESS_STORAGE !== "kv") {
    const upgradedHash = await passwordHash(password);
    const upgraded = await updateUser(u.id, current => current.passwordHash === u.passwordHash
      ? { ...current, passwordHash: upgradedHash }
      : null);
    if (!upgraded) return null;
    signedIn = upgraded;
  }
  await setSession(signedIn);
  return toPublic(signedIn);
}

async function setSession(u: StoredUser): Promise<void> {
  (await cookies()).set(COOKIE, sessionToken(u,Date.now()+30*86400000), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production" && process.env.EDGEPRESS_INSECURE_HTTP !== "1",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
}

export async function currentUser(): Promise<User | null> {
  const value = (await cookies()).get(COOKIE)?.value;
  if (!value) return null;
  const [id,expiry] = value.split("."); const exp=Number(expiry); if(!Number.isFinite(exp)||exp<=Date.now())return null;
  const users = await readAll();
  const u = users.find((x) => x.id === id);
  if (!u || !safeEqual(sessionToken(u,exp),value)) return null;
  return toPublic(u);
}

export async function signOutUser(): Promise<void> {
  (await cookies()).delete(COOKIE);
}

// ---- admin helpers ----
export async function listUsers(): Promise<User[]> {
  return (await readAll()).map(toPublic).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function findUserByEmail(email: string): Promise<User | null> {
  const u = (await readAll()).find((x) => x.email === email.trim().toLowerCase());
  return u ? toPublic(u) : null;
}

export async function setBusinessVerified(id: string, verified: boolean): Promise<boolean> {
  return !!await updateUser(id, user => user.business && user.role === "business"
    ? { ...user, business: { ...user.business, verified } }
    : null);
}

/** Admin sets a temporary password directly (user's sessions are invalidated). */
export async function adminSetUserPassword(id: string, newPassword: string): Promise<boolean> {
  if (!validPassword(newPassword)) return false;
  const hashedPassword = await passwordHash(newPassword);
  return !!await updateUser(id, user => ({ ...user, passwordHash: hashedPassword, passwordReset: null }));
}

export async function deleteUser(id: string): Promise<boolean> {
  return atomicUpdate<StoredUser[], boolean>(FILE, [], users => {
    const next = users.filter(user => user.id !== id);
    return { next, result: next.length !== users.length };
  });
}

function updateUser(id: string, change: (user: StoredUser) => StoredUser | null): Promise<StoredUser | null> {
  return atomicUpdate<StoredUser[], StoredUser | null>(FILE, [], users => {
    const current = users.find(user => user.id === id);
    const updated = current ? change(current) : null;
    return { next: updated ? users.map(user => user.id === id ? updated : user) : users, result: updated };
  });
}

// ---- password reset (token) ----
type LegacyResetDoc = Record<string, { userId: string; expiresAt: number }>;

/**
 * Creates a one-time reset token for the account with this email (24h expiry).
 * Returns the PLAINTEXT token (only the hash is stored) or null if no account.
 */
export async function createResetToken(email: string): Promise<{ token: string; user: User } | null> {
  const user = (await readAll()).find((account) => account.email === email.trim().toLowerCase());
  if (!user) return null;
  const token = randomBytes(24).toString("hex");
  const passwordReset = { hash: hash(token), expiresAt: Date.now() + RESET_TTL_MS };
  const updated = await updateUser(user.id, current => ({ ...current, passwordReset }));
  return updated ? { token, user: toPublic(updated) } : null;
}

/** Consumes the token and sets the new password. Returns the user or null. */
export async function resetPasswordWithToken(token: string, newPassword: string): Promise<User | null> {
  if (!/^[a-f0-9]{48}$/.test(token) || !validPassword(newPassword)) return null;
  const tokenHash = hash(token);
  const users = await readAll();
  const modern = users.find(user => user.passwordReset?.hash === tokenHash);
  const legacy = modern ? undefined : (await readJsonDoc<LegacyResetDoc>(RESETS_FILE, {}))[tokenHash];
  const candidate = modern ?? (legacy && users.find(user => user.id === legacy.userId && user.passwordReset === undefined));
  const initialExpiry = modern?.passwordReset?.expiresAt ?? legacy?.expiresAt ?? 0;
  if (!candidate || initialExpiry <= Date.now()) return null;

  const newHash = await passwordHash(newPassword);
  const updated = await updateUser(candidate.id, user => {
    const reset = user.passwordReset;
    const now = Date.now();
    const modernMatch = reset && reset.expiresAt > now && safeEqual(reset.hash, tokenHash);
    const legacyMatch = reset === undefined && legacy?.userId === user.id && legacy.expiresAt > now;
    return modernMatch || legacyMatch ? { ...user, passwordHash: newHash, passwordReset: null } : null;
  });
  return updated ? toPublic(updated) : null;
}

export function passwordResetUrl(requestUrl: string, language: "en" | "fr"): URL | null {
  const origin = trustedSiteOrigin(requestUrl);
  return origin ? new URL(`/${language}/account/reset`, origin) : null;
}
