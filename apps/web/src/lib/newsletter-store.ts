import { appSecret, safeEqual } from "./security";
import { secretRing } from "@edgepress/core/document-crypto";
import "server-only";
import { createHmac, randomUUID, randomBytes, createHash } from "node:crypto";
import { readJsonDoc, atomicUpdate } from "./storage";

/**
 * Newsletter — subscriber list (race-safe append-log) + campaign history.
 * Sending goes through Resend's batch endpoint in chunks; without an API key
 * everything logs instead of sending, so the feature works key-free.
 */

export interface Subscriber {
  id: string;
  email: string;
  locale?: string;
  createdAt: string;
  confirmedAt?: string;
}

export interface Campaign {
  id: string;
  subject: string;
  sentAt: string;
  recipients: number;
  /** false = logged only (no RESEND_API_KEY). */
  delivered: boolean;
}

const SUBS_KEY = "newsletter-consent.json";
const CAMPAIGNS_KEY = "newsletter-campaigns.json";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
type Pending = Subscriber & { digest: string; expiresAt: number };
type Consent = { active: Subscriber[]; pending: Pending[] };
const empty: Consent = {active: [], pending: []};
const digest = (s:string) => createHash("sha256").update(s).digest("hex");
export async function getSubscribers(): Promise<Subscriber[]> {
  return (await readJsonDoc<Consent>(SUBS_KEY,empty)).active.filter(s=>!!s.confirmedAt);
}
export async function subscribe(emailRaw: string, locale?: string): Promise<{ email: string; token: string|null } | {error:string}> {
  const email=String(emailRaw??"").trim().toLowerCase();
  if(email.length>120 || !EMAIL_RE.test(email)) return {error:"Enter a valid email address"};
  const token=randomBytes(32).toString("hex"), now=Date.now();
  return atomicUpdate<Consent,{email:string;token:string|null}>(SUBS_KEY,empty,c=>{
    const pending=c.pending.filter(x=>x.expiresAt>now);
    if(c.active.some(x=>x.email===email) || pending.some(x=>x.email===email && x.expiresAt>now+23*3600000))return {next:c,result:{email,token:null}};
    const sub:Pending={id:randomUUID(),email,locale,createdAt:new Date(now).toISOString(),digest:digest(token),expiresAt:now+86400000};
    return {next:{active:c.active,pending:[...pending.filter(x=>x.email!==email),sub]},result:{email,token}};
  });
}
export async function releasePendingSubscription(token: string): Promise<void> {
  const tokenDigest = digest(token);
  await atomicUpdate<Consent, undefined>(SUBS_KEY, empty, (consent) => ({
    next: { ...consent, pending: consent.pending.filter((item) => item.digest !== tokenDigest) },
    result: undefined,
  }));
}

export async function confirmSubscription(token:string):Promise<boolean>{
  if (!/^[a-f0-9]{64}$/.test(token)) return false;
  const tokenHash = digest(token);
  const matches = (item: Pending) => item.expiresAt > Date.now() && safeEqual(item.digest, tokenHash);
  if (!(await readJsonDoc<Consent>(SUBS_KEY, empty)).pending.some(matches)) return false;
  return atomicUpdate<Consent,boolean>(SUBS_KEY,empty,c=>{
    const match = c.pending.find(matches);
    if (!match) return { result: false };
    const sub:Subscriber={id:match.id,email:match.email,locale:match.locale,createdAt:match.createdAt,confirmedAt:new Date().toISOString()};
    return {next:{active:[...c.active.filter(x=>x.email!==match.email),sub],pending:c.pending.filter(x=>x.email!==match.email)},result:true};
  });
}
export async function unsubscribe(email: string): Promise<boolean> {
  const target=String(email).trim().toLowerCase();
  return atomicUpdate<Consent,boolean>(SUBS_KEY,empty,c=>({next:{active:c.active.filter(x=>x.email!==target),pending:c.pending.filter(x=>x.email!==target)},result:c.active.some(x=>x.email===target)||c.pending.some(x=>x.email===target)}));
}

/** Unsubscribe links are signed so nobody can remove someone else's address. */
const unsubscribeSecrets = (): string[] => { const ring = secretRing(process.env.EDGEPRESS_UNSUBSCRIBE_SECRET); return ring.length ? ring : [appSecret()]; };
const tokenWith = (secret: string, email: string) => createHmac("sha256", secret).update(`unsub:${email.toLowerCase()}`).digest("hex");
export function unsubscribeToken(email: string): string {
  return tokenWith(unsubscribeSecrets()[0], email);
}
/** Links in already-sent emails keep working after ADMIN_SECRET rotates (any secret in the ring verifies). */
export function isValidUnsubscribe(email: string, token?: string): boolean {
  return !!token && unsubscribeSecrets().some((secret) => safeEqual(token, tokenWith(secret, email)));
}

export async function unsubscribeById(id:string, token:string):Promise<boolean>{
 const subscriber=(await getSubscribers()).find(s=>s.id===id);
 return !!subscriber && isValidUnsubscribe(subscriber.email,token) && await unsubscribe(subscriber.email);
}
export async function getCampaigns(): Promise<Campaign[]> {
  return readJsonDoc<Campaign[]>(CAMPAIGNS_KEY, []);
}

export async function recordCampaign(c: Omit<Campaign, "id" | "sentAt">): Promise<Campaign> {
  const full: Campaign = { ...c, id: randomUUID(), sentAt: new Date().toISOString() };
  return atomicUpdate<Campaign[],Campaign>(CAMPAIGNS_KEY,[],list=>({next:[full,...list].slice(0,100),result:full}));
}
