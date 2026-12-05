import "server-only";
import { safeEqual } from "./security";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readJsonDoc, atomicUpdate, getKV } from "./storage";

/** Content-API keys. Full token is shown once at creation; only a sha256 hash
 *  is stored. Presenting a key grants read access to draft/unpublished content. */

export interface ApiKey {
  id: string;
  label: string;
  prefix: string; // first 8 chars, for identification in the UI
  hash: string;
  createdAt: string;
  lastUsed?: string;
  scopes?: string[];
}

const KEY = "content-api-keys.json";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

function publicView(k: ApiKey): Omit<ApiKey, "hash"> {
  return { id: k.id, label: k.label, prefix: k.prefix, createdAt: k.createdAt, lastUsed: k.lastUsed, scopes: k.scopes ?? [] };
}

export async function listApiKeys(): Promise<Omit<ApiKey, "hash">[]> {
  return (await readJsonDoc<ApiKey[]>(KEY, [])).map(publicView);
}

export async function createApiKey(label: string, scopes: string[] = ["site:status"]): Promise<{ token: string; key: Omit<ApiKey, "hash"> }> {
  const token = "ep_" + randomBytes(24).toString("hex");
  const key: ApiKey = {
    id: randomUUID().slice(0, 8),
    label: String(label ?? "").trim().slice(0, 60) || "API key",
    prefix: token.slice(0, 11),
    hash: sha(token),
    createdAt: new Date().toISOString(),
    scopes: [...new Set(scopes.filter(s => s === "site:status" || /^draft:[a-z0-9][a-z0-9_-]{0,79}$/.test(s)))],
  };
  if (!key.scopes?.length) throw new Error("A valid scope is required");
  await atomicUpdate<ApiKey[], null>(KEY, [], keys => ({next:[...keys,key], result:null}));
  return { token, key: publicView(key) };
}

export async function revokeApiKey(id: string): Promise<boolean> {
  return atomicUpdate<ApiKey[], boolean>(KEY, [], keys => ({next:keys.filter(k=>k.id!==id),result:keys.some(k=>k.id===id)}));
}

/** Validate a presented token. Returns true if it matches. */
export async function verifyApiKey(token: string | null | undefined, scope: string): Promise<boolean> {
  if (!token || token.length > 100) return false;
  const store=await getKV();
  if (store && !store.compareAndSwap) return false;
  const h = sha(token.trim());
  const keys = await readJsonDoc<ApiKey[]>(KEY, []);
  const match = keys.find((k) => safeEqual(k.hash,h) && k.scopes?.includes(scope));
  if (!match) return false;

  return true;
}

/** Extract a bearer token from an Authorization header. */
export function tokenFromRequest(request: Request): string | null {
  const auth = request.headers.get("authorization");
  if (auth?.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  return null;
}
