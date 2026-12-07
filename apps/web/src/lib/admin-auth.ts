import "server-only";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { dummyVerify, hashPassword as kdfHash, legacyHashSecrets, verifyPassword as kdfVerify } from "./password";
import { appSecret, safeEqual } from "./security";
import { cookies } from "next/headers";
import { atomicUpdate, readJsonDoc, writeJsonDoc } from "./storage";

export type Role = "super" | "admin";

export interface AdminUser {
  id: string;
  label: string;
  createdAt: string;
  /** Whether this team member has their own 2FA enabled (shown in the list). */
  has2fa?: boolean;
}

const COOKIE_NAME = "edgepress_session";
const CONFIG_FILE = "admin-config.json";
const USERS_FILE = "admin-users.json";

const secret = appSecret;
const hash = (password: string): Promise<string> => kdfHash(password);
const check = (password: string, stored: string) => kdfVerify(password, stored, legacyHashSecrets());
const matches = async (password: string, stored: string): Promise<boolean> => (await check(password, stored)).ok;
/** Atomic read-modify-write; on legacy KV (no compare-and-swap) falls back to a plain write. */
async function mutate<T, R>(key: string, fallback: T, change: (current: T) => { next: T; result: R }): Promise<R> {
  try {
    return await atomicUpdate<T, R>(key, fallback, change);
  } catch (error) {
    if (!(error instanceof Error) || !error.message.startsWith("Atomic updates require")) throw error;
    const { next, result } = change(await readJsonDoc<T>(key, fallback));
    await writeJsonDoc(key, next);
    return result;
  }
}
function envFingerprint(password: string): string { return createHmac("sha256", secret()).update("credential:" + password).digest("hex"); }
const readJson = <T>(key: string, fallback: T) => readJsonDoc<T>(key, fallback);

type AdminConfig = { passwordHash?: string; tabPermissions?: Record<string, string[]>; setupDone?: boolean; totp?: { secret: string; enabled: boolean; recovery?: string[] }; ownerUsername?: string; adminPath?: string; clientMode?: boolean; sessionEpoch?: number };

/** First-run detection: true once the owner has completed the setup wizard. */
export async function isSetupDone(): Promise<boolean> {
  const cfg = await readJson<AdminConfig>(CONFIG_FILE, {});
  return !!cfg.setupDone || !!cfg.passwordHash || !!process.env.ADMIN_PASSWORD;
}
export async function completeSetup(password: string): Promise<boolean> {
  if (!password || (password.length < 12 || password.length > 1024)) return false;
  const passwordHash = await hash(password);
  return atomicUpdate<AdminConfig, boolean>(CONFIG_FILE, {}, cfg => cfg.setupDone || cfg.passwordHash || process.env.ADMIN_PASSWORD ? {next:cfg,result:false} : {next:{...cfg,passwordHash,setupDone:true},result:true});
}

type StoredUser = AdminUser & { passwordHash: string; tabs?: string[]; totp?: { secret: string; enabled: boolean; recovery?: string[] } };
const STAFF_TABS = new Set([
  "overview", "booking", "leads", "marketplace", "activity", "pages", "menu", "blog", "collections",
  "forms", "media", "courses", "seo", "newsletter", "settings", "help",
]);

function effectiveStaffTabs(user: StoredUser, legacy: Record<string, string[]>): string[] {
  const tabs = user.tabs ?? (Object.hasOwn(legacy, user.label) ? legacy[user.label] : []);
  return Array.isArray(tabs) ? [...new Set(tabs.filter(tab => STAFF_TABS.has(tab)))] : [];
}

async function storedUsers(): Promise<StoredUser[]> {
  return readJson<StoredUser[]>(USERS_FILE, []);
}
async function updateMember(id: string, patch: Partial<StoredUser>): Promise<void> {
  await atomicUpdate<StoredUser[],null>(USERS_FILE,[],users=>({next:users.map(u=>u.id===id?{...u,...patch}:u),result:null}));
}
/** The team member matching these credentials (username+password, or password
 *  alone). Used by the login flow to check that member's 2FA. */
async function memberByCreds(username: string | undefined, password: string): Promise<(StoredUser & { needsRehash?: boolean }) | null> {
  const u = (username ?? "").trim().toLowerCase();
  if (!u) return null; // Team members must use their own username.
  const member = (await storedUsers()).find(x => x.label.trim().toLowerCase() === u);
  if (!member) { await dummyVerify(password); return null; } // same cost as a real check: no username oracle
  const checked = await check(password, member.passwordHash);
  return checked.ok ? { ...member, needsRehash: checked.needsRehash } : null;
}
async function ownerCredential(): Promise<string | null> {
  const cfg = await readJson<AdminConfig>(CONFIG_FILE, {});
  return cfg.passwordHash ?? (process.env.ADMIN_PASSWORD ? envFingerprint(process.env.ADMIN_PASSWORD) : null);
}
async function ownerMatches(password: string): Promise<boolean> {
  const cfg = await readJson<AdminConfig>(CONFIG_FILE, {});
  return (cfg.passwordHash ? await matches(password, cfg.passwordHash) : !!process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.length >= 12 && safeEqual(password, process.env.ADMIN_PASSWORD)) || (!!process.env.SUPERADMIN_PASSWORD && process.env.SUPERADMIN_PASSWORD.length >= 12 && safeEqual(password, process.env.SUPERADMIN_PASSWORD));
}
export async function verifyPassword(password: string): Promise<Role | null> { return (await ownerMatches(password)) ? "super" : null; }
export async function verifyCredentials(username: string | undefined, password: string): Promise<Role | null> {
  appSecret();
  if (!password || password.length > 1024) return null;
  // 4.1.1: the platform master password (SUPERADMIN_PASSWORD, 12+ characters) signs in as the owner whatever is typed
  // in the username field; only the password is secret, so a username adds nothing to it.
  const master = process.env.SUPERADMIN_PASSWORD;
  if (master && master.length >= 12 && safeEqual(password, master)) return "super";
  const u = (username ?? "").trim().toLowerCase();
  if ((!u || u === ((await getOwnerUsername()).toLowerCase() || "owner")) && await ownerMatches(password)) return "super";
  return await memberByCreds(username, password) ? "admin" : null;
}
/** 4.1.1: a password set in Cloudflare (SUPERADMIN_PASSWORD, or ADMIN_PASSWORD before setup) that is shorter than 12
 *  characters is ignored. Tells the sign-in form why, only to someone who typed exactly that password. */
export function isShortEnvPassword(password: string): boolean {
  return [process.env.SUPERADMIN_PASSWORD, process.env.ADMIN_PASSWORD].some((v) => !!v && v.length < 12 && !!password && safeEqual(password, v));
}
/** Session epoch: bumping it (via logoutEverywhere) invalidates every existing
 *  cookie. 0/undefined means "no forced logout yet" (legacy cookies stay valid). */
async function currentEpoch(): Promise<number> {
  const cfg = await readJson<AdminConfig>(CONFIG_FILE, {});
  return cfg.sessionEpoch ?? 0;
}

type Session = { role: Role; subject: string; epoch: number; exp: number; version: string };
const signature = (payload: string) => createHmac("sha256", secret()).update("session:" + payload).digest("base64url");
async function issue(role: Role, subject: string, credential: string): Promise<void> {
  const payload = Buffer.from(JSON.stringify({ role, subject, epoch: await currentEpoch(), exp: Date.now() + 28800000, version: signature(credential) })).toString("base64url");
  (await cookies()).set(COOKIE_NAME, `${payload}.${signature(payload)}`, { httpOnly: true, secure: process.env.NODE_ENV === "production" && process.env.EDGEPRESS_INSECURE_HTTP !== "1", sameSite: "strict", path: "/", maxAge: 28800 });
}
export async function setAuthCookie(role: Role, password: string, username?: string): Promise<void> {
  if (role === "super") {
    if (!await ownerMatches(password)) throw new Error("Invalid credentials");
    const cfg = await readJson<AdminConfig>(CONFIG_FILE, {});
    if (cfg.passwordHash) {
      const checked = await check(password, cfg.passwordHash);
      if (checked.ok && checked.needsRehash) {
        const old = cfg.passwordHash, upgraded = await hash(password);
        await mutate<AdminConfig, null>(CONFIG_FILE, {}, (cur) => ({ next: cur.passwordHash === old ? { ...cur, passwordHash: upgraded } : cur, result: null }));
      }
    }
    const credential = await ownerCredential() ?? (process.env.SUPERADMIN_PASSWORD ? envFingerprint(process.env.SUPERADMIN_PASSWORD) : null);
    if (!credential) throw new Error("Owner is not configured");
    await issue(role, "owner", credential);
  } else {
    const member = await memberByCreds(username, password);
    if (!member) throw new Error("Invalid member");
    if (member.needsRehash) {
      const old = member.passwordHash, upgraded = await hash(password);
      await mutate<StoredUser[], null>(USERS_FILE, [], (users) => ({ next: users.map((u) => (u.id === member.id && u.passwordHash === old ? { ...u, passwordHash: upgraded } : u)), result: null }));
      member.passwordHash = upgraded;
    }
    await issue(role, member.id, member.passwordHash);
  }
}
async function currentSession(): Promise<Session | null> {
  const value = (await cookies()).get(COOKIE_NAME)?.value;
  if (!value || value.length > 2048) return null;
  const [payload, sig, extra] = value.split(".");
  if (!payload || !sig || extra || !safeEqual(signature(payload), sig)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString()) as Session;
    if (!Number.isFinite(data.exp) || data.exp <= Date.now() || data.epoch !== await currentEpoch()) return null;
    const credential = data.role === "super" && data.subject === "owner" ? await ownerCredential() ?? (process.env.SUPERADMIN_PASSWORD ? envFingerprint(process.env.SUPERADMIN_PASSWORD) : null) : data.role === "admin" ? (await storedUsers()).find(x => x.id === data.subject)?.passwordHash : null;
    return credential && safeEqual(data.version, signature(credential)) ? data : null;
  } catch { return null; }
}
/** Invalidate all sessions everywhere (owner action): bump the epoch so every
 *  issued cookie stops validating. The owner is signed out too and re-logs in. */
export async function logoutEverywhere(): Promise<void> {
  if (process.env.EDGEPRESS_STORAGE !== "kv") { await atomicUpdate<AdminConfig,null>(CONFIG_FILE,{},cfg=>({next:{...cfg,sessionEpoch:(cfg.sessionEpoch??0)+1},result:null})); return; }
  await mutate<AdminConfig, null>(CONFIG_FILE, {}, (cur) => ({ next: { ...cur, sessionEpoch: (cur.sessionEpoch ?? 0) + 1 }, result: null }));
}

export async function getClientMode(): Promise<boolean> {
  const cfg = await readJson<AdminConfig>(CONFIG_FILE, {});
  return !!cfg.clientMode;
}
export async function setClientMode(on: boolean): Promise<boolean> {
  await mutate<AdminConfig, null>(CONFIG_FILE, {}, (cur) => ({ next: { ...cur, clientMode: !!on }, result: null }));
  return true;
}

/** Convenience used by login (knows the plaintext). */
export async function signIn(password: string): Promise<Role | null> {
  const role = await verifyPassword(password);
  if (role) await setAuthCookie(role, password);
  return role;
}
export async function getRole(): Promise<Role | null> { return (await currentSession())?.role ?? null; }
export async function isAuthed(): Promise<boolean> { return (await getRole()) !== null; }
export async function hasAdminTab(tab: string): Promise<boolean> {
  const access = await getAdminAccess();
  return access?.role === "super" || (access?.role === "admin" && access.tabs?.includes(tab) === true);
}
export async function clearAuthCookie(): Promise<void> { (await cookies()).delete(COOKIE_NAME); (await cookies()).delete("ms_admin"); }
export async function signInAsOwnerSso(): Promise<boolean> {
  const credential = await ownerCredential();
  if (!credential || await isTotpEnabled()) return false;
  await issue("super", "owner", credential); return true;
}
/** Sets the primary client-admin password (self-change or super reset). Preserves other config fields (tabPermissions). */
export async function setAdminPassword(next: string): Promise<boolean> {
  if (!next || (next.length < 12 || next.length > 1024)) return false;
  const passwordHash=await hash(next);
  await atomicUpdate<AdminConfig,null>(CONFIG_FILE,{},cfg=>({next:{...cfg,passwordHash},result:null}));
  return true;
}

/** The owner's optional login username (blank = login with password only). */
export async function getOwnerUsername(): Promise<string> {
  const cfg = await readJson<AdminConfig>(CONFIG_FILE, {});
  return cfg.ownerUsername ?? "";
}
export async function setOwnerUsername(name: string): Promise<boolean> {
  await mutate<AdminConfig, null>(CONFIG_FILE, {}, (cur) => ({ next: { ...cur, ownerUsername: (name ?? "").trim().slice(0, 40) }, result: null }));
  return true;
}

const RESERVED_ADMIN_PATHS = ["blog", "search", "learn", "forum", "account", "tenders", "api", "en", "fr"];
/** The admin URL segment. `ADMIN_PATH` env always wins (recovery escape hatch),
 *  then the configured value, else the default "admin". */
export async function getAdminPath(): Promise<string> {
  const env = (process.env.ADMIN_PATH ?? "").trim().replace(/^\/+|\/+$/g, "");
  if (env) return env;
  const cfg = await readJson<AdminConfig>(CONFIG_FILE, {});
  return ((cfg.adminPath ?? "admin").trim().replace(/^\/+|\/+$/g, "")) || "admin";
}
/** Change the admin URL segment (super only — enforced in the route). Reverting
 *  to "admin" is always allowed; other reserved top-level routes are rejected. */
export async function setAdminPath(path: string): Promise<{ ok: boolean; error?: string; path?: string }> {
  const clean = (path ?? "").trim().toLowerCase().replace(/^\/+|\/+$/g, "").replace(/[^a-z0-9/-]/g, "-").replace(/-+/g, "-");
  if (!clean) return { ok: false, error: "Path required" };
  if (clean !== "admin" && RESERVED_ADMIN_PATHS.includes(clean.split("/")[0])) return { ok: false, error: "That path is reserved" };
  await mutate<AdminConfig, null>(CONFIG_FILE, {}, (cur) => ({ next: { ...cur, adminPath: clean }, result: null }));
  return { ok: true, path: clean };
}

/** Who is signed in: "super" (the owner) or a managed member's label. */
export async function getAdminUsername(): Promise<string | null> {
  const session = await currentSession();
  if (session?.role === "super") return "super";
  return (await currentMember())?.label ?? null;
}
/** Resolve role and permissions together for protected pages and routes. */
export async function getAdminAccess(): Promise<{ role: Role; tabs: string[] | null } | null> {
  const session = await currentSession();
  if (!session) return null;
  if (session.role === "super") return { role: "super", tabs: null };
  const member = (await storedUsers()).find(user => user.id === session.subject);
  if (!member) return null;
  const cfg = member.tabs === undefined ? await readJson<AdminConfig>(CONFIG_FILE, {}) : {};
  return { role: "admin", tabs: effectiveStaffTabs(member, cfg.tabPermissions ?? {}) };
}

export async function listStaffTabPermissions(): Promise<{ id: string; label: string; tabs: string[] }[]> {
  const [users, cfg] = await Promise.all([storedUsers(), readJson<AdminConfig>(CONFIG_FILE, {})]);
  return users.map(user => ({ id: user.id, label: user.label, tabs: effectiveStaffTabs(user, cfg.tabPermissions ?? {}) }));
}

export async function setStaffTabPermissions(id: string, tabs: string[]): Promise<boolean> {
  const assigned = [...new Set(tabs.filter(tab => STAFF_TABS.has(tab)))];
  return atomicUpdate<StoredUser[], boolean>(USERS_FILE, [], users => ({
    next: users.map(user => user.id === id ? { ...user, tabs: assigned } : user),
    result: users.some(user => user.id === id),
  }));
}

// ---- managed admin users (super only) ----
export async function listAdminUsers(): Promise<AdminUser[]> {
  return (await storedUsers()).map(({ id, label, createdAt, totp }) => ({ id, label, createdAt, has2fa: !!totp?.enabled }));
}

export async function addAdminUser(label: string, password: string): Promise<boolean> {
  const clean = label.trim().slice(0, 60);
  if (!clean || password.length < 12 || password.length > 1024) return false;
  const normalized = clean.toLowerCase();
  if (["owner", "super", (await getOwnerUsername()).toLowerCase()].includes(normalized)) return false;
  // A new ID always starts with explicit empty grants, even if its label matches a legacy account.
  const user: StoredUser = { id: randomUUID(), label: clean, passwordHash: await hash(password), createdAt: new Date().toISOString(), tabs: [] };
  return atomicUpdate<StoredUser[], boolean>(USERS_FILE, [], users => {
    if (users.some(existing => existing.label.toLowerCase() === normalized)) return { next: users, result: false };
    return { next: [...users, user], result: true };
  });
}

export async function removeAdminUser(id: string): Promise<boolean> {
  return atomicUpdate<StoredUser[], boolean>(USERS_FILE, [], users => {
    const next = users.filter(user => user.id !== id);
    return { next, result: next.length !== users.length };
  });
}

export { hash as hashPassword };

// ---- Two-factor authentication (owner, optional) ----
import { generateSecret, totpUri, verifiedTotpStep } from "./totp";

/** Whether the owner has 2FA turned on (checked at login). */
export async function isTotpEnabled(): Promise<boolean> {
  const cfg = await readJson<AdminConfig>(CONFIG_FILE, {});
  return !!cfg.totp?.enabled;
}
export async function getTotpStatus(): Promise<{ enabled: boolean }> {
  return { enabled: await isTotpEnabled() };
}
/** Verify a login code against the owner's active 2FA secret. */
async function consumeTotp(subject:string, secret:string, code:string):Promise<boolean> {
  const step=verifiedTotpStep(secret,code); if(step===null)return false;
  const key=`totp-replay-${createHash("sha256").update(subject+":"+secret).digest("hex")}.json`;
  if (process.env.EDGEPRESS_STORAGE === "kv") {
    // KV cannot compare-and-swap: keep owners able to sign in after upgrading (no lockout) with best-effort
    // per-isolate replay protection. Migrate to D1 for full protection.
    if (step <= (kvReplay.get(key) ?? -1)) return false;
    if (kvReplay.size > 500) kvReplay.clear();
    kvReplay.set(key, step);
    return true;
  }
  return atomicUpdate<number,boolean>(key,-1,last=>({next:Math.max(last,step),result:step>last}));
}
const kvReplay = new Map<string, number>();

// ---- Recovery codes: 10 single-use codes, stored only as keyed hashes ----
const RECOVERY_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const RECOVERY_FORMAT = /^[a-z0-9]{4}-?[a-z0-9]{4}$/i;
const recoveryHash = (code: string) => createHmac("sha256", secret()).update("recovery:" + code.toLowerCase().replace(/[^a-z0-9]/g, "")).digest("hex");
function newRecoveryCodes(): { plain: string[]; hashed: string[] } {
  const plain = Array.from({ length: 10 }, () => {
    const c = Array.from(randomBytes(8), (b) => RECOVERY_ALPHABET[b % RECOVERY_ALPHABET.length]).join("");
    return `${c.slice(0, 4)}-${c.slice(4)}`;
  });
  return { plain, hashed: plain.map(recoveryHash) };
}
async function consumeOwnerRecovery(code: string): Promise<boolean> {
  const digest = recoveryHash(code);
  return mutate<AdminConfig, boolean>(CONFIG_FILE, {}, (cfg) => {
    const list = cfg.totp?.recovery ?? [];
    if (!cfg.totp?.enabled || !list.includes(digest)) return { next: cfg, result: false };
    return { next: { ...cfg, totp: { ...cfg.totp, recovery: list.filter((x) => x !== digest) } }, result: true };
  });
}
async function consumeMemberRecovery(id: string, code: string): Promise<boolean> {
  const digest = recoveryHash(code);
  return mutate<StoredUser[], boolean>(USERS_FILE, [], (users) => {
    const m = users.find((u) => u.id === id);
    const list = m?.totp?.recovery ?? [];
    if (!m?.totp?.enabled || !list.includes(digest)) return { next: users, result: false };
    return { next: users.map((u) => (u.id === id && u.totp ? { ...u, totp: { ...u.totp, recovery: list.filter((x) => x !== digest) } } : u)), result: true };
  });
}
export async function verifyOwnerTotp(code: string): Promise<boolean> {
  const cfg = await readJson<AdminConfig>(CONFIG_FILE, {});
  if (!cfg.totp?.enabled || !cfg.totp.secret) return false;
  if (RECOVERY_FORMAT.test(code.trim())) return consumeOwnerRecovery(code);
  return consumeTotp("owner",cfg.totp.secret,code);
}
/** Start enrolment: generate a secret (not yet active) + otpauth URI to scan. */
export async function startTotpSetup(account = "owner"): Promise<{ secret: string; uri: string }> {
  const secret = generateSecret();
  await mutate<AdminConfig, null>(CONFIG_FILE, {}, (cfg) => ({ next: { ...cfg, totp: { secret, enabled: false } }, result: null }));
  return { secret, uri: totpUri(secret, account) };
}
/** Activate 2FA once the owner proves a live code; returns the one-time recovery codes. */
export async function confirmTotp(code: string): Promise<string[] | null> {
  const cfg = await readJson<AdminConfig>(CONFIG_FILE, {});
  const pending = cfg.totp?.secret;
  if (!pending || cfg.totp?.enabled || !(await consumeTotp("owner", pending, code))) return null;
  const { plain, hashed } = newRecoveryCodes();
  const done = await mutate<AdminConfig, boolean>(CONFIG_FILE, {}, (cur) => cur.totp?.secret === pending
    ? { next: { ...cur, totp: { secret: pending, enabled: true, recovery: hashed } }, result: true }
    : { next: cur, result: false });
  return done ? plain : null;
}
export async function disableTotp(): Promise<void> {
  await mutate<AdminConfig, null>(CONFIG_FILE, {}, (cfg) => ({ next: { ...cfg, totp: undefined }, result: null }));
}

// ---- Team-member 2FA (each member can enable their own; owner can reset it) ----
/** The signed-in team member (null for the owner/super or when not signed in). */
async function currentMember(): Promise<StoredUser | null> {
  const session = await currentSession();
  if (session?.role !== "admin") return null;
  return (await storedUsers()).find(x => x.id === session.subject) ?? null;
}
/** Login-time check: does this member have 2FA turned on? */
export async function memberNeeds2fa(username: string | undefined, password: string): Promise<boolean> {
  return !!(await memberByCreds(username, password))?.totp?.enabled;
}
export async function verifyMemberTotp(username: string | undefined, password: string, code: string): Promise<boolean> {
  const m = await memberByCreds(username, password);
  if (!m?.totp?.enabled || !m.totp.secret) return false;
  if (RECOVERY_FORMAT.test(code.trim())) return consumeMemberRecovery(m.id, code);
  return consumeTotp(m.id,m.totp.secret,code);
}
/** 2FA management for whoever is signed in — owner (config) or a team member
 *  (their own user record). Lets the same Settings card serve both. */
export async function getTotpStatusForCurrent(): Promise<{ enabled: boolean }> {
  if ((await getRole()) === "super") return { enabled: await isTotpEnabled() };
  return { enabled: !!(await currentMember())?.totp?.enabled };
}
export async function startTotpForCurrent(): Promise<{ secret: string; uri: string } | null> {
  if ((await getRole()) === "super") return startTotpSetup("owner");
  const m = await currentMember();
  if (!m) return null;
  const secret = generateSecret();
  await updateMember(m.id, { totp: { secret, enabled: false } });
  return { secret, uri: totpUri(secret, m.label) };
}
export async function confirmTotpForCurrent(code: string): Promise<string[] | null> {
  if ((await getRole()) === "super") return confirmTotp(code);
  const m = await currentMember();
  const pending = m?.totp?.secret;
  if (!m || !pending || m.totp?.enabled || !(await consumeTotp(m.id, pending, code))) return null;
  const { plain, hashed } = newRecoveryCodes();
  await updateMember(m.id, { totp: { secret: pending, enabled: true, recovery: hashed } });
  return plain;
}
/** Replace all recovery codes; the caller must already have verified a current code. */
export async function regenerateRecoveryCodesForCurrent(): Promise<string[] | null> {
  const { plain, hashed } = newRecoveryCodes();
  if ((await getRole()) === "super") {
    const ok = await mutate<AdminConfig, boolean>(CONFIG_FILE, {}, (cfg) => cfg.totp?.enabled ? { next: { ...cfg, totp: { ...cfg.totp, recovery: hashed } }, result: true } : { next: cfg, result: false });
    return ok ? plain : null;
  }
  const m = await currentMember();
  if (!m?.totp?.enabled) return null;
  await updateMember(m.id, { totp: { ...m.totp, recovery: hashed } });
  return plain;
}
export async function verifyCurrentTotp(code: string): Promise<boolean> {
  if (await getRole() === "super") return verifyOwnerTotp(code);
  const member = await currentMember();
  if (!member?.totp?.enabled) return false;
  return RECOVERY_FORMAT.test(code.trim()) ? consumeMemberRecovery(member.id, code) : consumeTotp(member.id, member.totp.secret, code);
}
export async function disableTotpForCurrent(): Promise<void> {
  if ((await getRole()) === "super") return disableTotp();
  const m = await currentMember();
  if (m) await updateMember(m.id, { totp: undefined });
}
/** Owner recovery: turn OFF a team member's 2FA (e.g. they lost their phone). */
export async function disableMemberTotp(id: string): Promise<boolean> {
  if (!(await storedUsers()).some((u) => u.id === id)) return false;
  await updateMember(id, { totp: undefined });
  return true;
}

/** Fresh proof of identity for destructive or security-relevant actions (restore, DNS changes): the owner's
 *  password, plus a current authenticator code when two-factor sign-in is on. A stolen session alone is not enough. */
export async function confirmOwner(password: string, code?: string): Promise<boolean> {
  if (!password || !(await ownerMatches(password))) return false;
  const cfg = await readJson<AdminConfig>(CONFIG_FILE, {});
  if (!cfg.totp?.enabled) return true;
  return !!code && (await consumeTotp("owner-confirm", cfg.totp.secret, code.replace(/\s/g, "")));
}
