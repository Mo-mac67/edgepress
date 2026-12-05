import { isStaging } from "./staging";
import { safeFetch } from "@/lib/safe-fetch";
import "server-only";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { readJsonDoc, atomicUpdate } from "./storage";
import { sandboxBlocks } from "./sandbox";

/**
 * Outbound webhooks. Register a URL + the events it wants; EdgePress POSTs a
 * signed JSON payload whenever a matching event fires (content changes, leads,
 * etc.). Signature: HMAC-SHA256 of timestamp.deliveryId.rawBody, header `x-edgepress-signature`.
 * Receivers written for 2.4 or older can verify `x-edgepress-signature-legacy` (HMAC-SHA256 of the raw body)
 * while they migrate; it carries no replay protection.
 */

export const WEBHOOK_EVENTS = [
  "entry.created",
  "entry.updated",
  "entry.deleted",
  "entry.published",
  "lead.created",
  "form.submitted",
  "order.paid",
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export interface Webhook {
  id: string;
  url: string;
  events: string[];
  secret: string;
  active: boolean;
  createdAt: string;
  lastStatus?: number;
  lastFiredAt?: string;
}

const KEY = "webhooks.json";

export async function listWebhooks(): Promise<Webhook[]> {
  return readJsonDoc<Webhook[]>(KEY, []);
}
export async function addWebhook(url: string, events: string[]): Promise<Webhook | { error: string }> {
  try {
    const parsed = new URL(url);
    if(parsed.protocol!=="https:"||parsed.username||parsed.password||parsed.port||!(process.env.EDGEPRESS_OUTBOUND_HOSTS??"").split(",").map(x=>x.trim().toLowerCase()).includes(parsed.hostname)) throw Error("Unapproved host");
  } catch {
    return { error: "Invalid URL" };
  }
  const valid = events.filter((e) => (WEBHOOK_EVENTS as readonly string[]).includes(e));
  if (valid.length === 0) return { error: "Select at least one event" };
  const hook: Webhook = {
    id: randomUUID().slice(0, 8),
    url,
    events: valid,
    secret: "whsec_" + randomBytes(16).toString("hex"),
    active: true,
    createdAt: new Date().toISOString(),
  };
  await atomicUpdate<Webhook[],null>(KEY,[],hooks=>({next:[...hooks,hook],result:null}));
  return hook;
}
export async function removeWebhook(id: string): Promise<boolean> {
  return atomicUpdate<Webhook[],boolean>(KEY,[],hooks=>({next:hooks.filter(h=>h.id!==id),result:hooks.some(h=>h.id===id)}));
}

async function persistResult(id: string, status: number): Promise<void> {
  await atomicUpdate<Webhook[],null>(KEY,[],hooks=>({next:hooks.map(h=>h.id===id?{...h,lastStatus:status,lastFiredAt:new Date().toISOString()}:h),result:null}));
}
type Delivery={id:string;hookId:string;event:WebhookEvent;body:string;attempts:number;due:number;state:"pending"|"sending"|"delivered"|"failed";status?:number};
const QUEUE="webhook-deliveries.json";
const MAX_ATTEMPTS=5;
export function webhookSignature(secret:string, timestamp:string, id:string, body:string):string {
  return createHmac("sha256",secret).update(`${timestamp}.${id}.${body}`).digest("hex");
}
async function deliver(h:Webhook,event:string,body:string,id:string):Promise<number>{
  const timestamp=String(Math.floor(Date.now()/1000));
  try {const res=await safeFetch(h.url,{method:"POST",headers:{"Content-Type":"application/json","x-edgepress-event":event,"x-edgepress-timestamp":timestamp,"x-edgepress-delivery":id,"x-edgepress-signature":webhookSignature(h.secret,timestamp,id,body)},body,signal:AbortSignal.timeout(5000)});return res.status;}catch{return 0;}
}
export async function runWebhookQueue():Promise<number>{
  if(sandboxBlocks("deliver-webhook"))return 0;
  let count=0;
  for(let i=0;i<10;i++){
    const now=Date.now();
    const job=await atomicUpdate<Delivery[],Delivery|null>(QUEUE,[],list=>{
      const candidate=list.find(j=>(j.state==="pending"||j.state==="sending")&&j.due<=now);
      if(!candidate)return {result:null};
      const next:Delivery={...candidate,state:"sending",attempts:candidate.attempts+1,due:now+120000};
      return {next:list.map(j=>j.id===next.id?next:j),result:next};
    });
    if(!job)break;
    const hook=(await listWebhooks()).find(h=>h.id===job.hookId&&h.active);
    const status=hook&&job.attempts<=MAX_ATTEMPTS?await deliver(hook,job.event,job.body,job.id):0;
    const success=status>=200&&status<300;
    await atomicUpdate<Delivery[],null>(QUEUE,[],list=>({next:list.map(j=>j.id===job.id&&j.attempts===job.attempts?{...j,status,state:success?"delivered":!hook||job.attempts>=MAX_ATTEMPTS?"failed":"pending",due:Date.now()+60000*2**Math.min(job.attempts,5),body:success||!hook||job.attempts>=MAX_ATTEMPTS?"":j.body}:j),result:null}));
    if(hook)await persistResult(hook.id,status); if(success)count++;
  }return count;
}
export async function listWebhookDeliveries(){return (await readJsonDoc<Delivery[]>(QUEUE,[])).map(({body, ...delivery}) => { void body; return delivery; });}
export async function enqueueWebhook(event: WebhookEvent, payload: unknown, dedupeKey?: string): Promise<boolean> {
  if (sandboxBlocks("deliver-webhook") || isStaging()) return false;
  const hooks = (await listWebhooks()).filter(hook => hook.active && hook.events.includes(event));
  if (!hooks.length) return false;
  const at = new Date().toISOString();
  const due = Date.now();
  const body = JSON.stringify({ event, at, data: payload });
  if (Buffer.byteLength(body) > 32000) throw new Error("Webhook payload too large");
  const jobs: Delivery[] = hooks.map(hook => ({
    id: dedupeKey
      ? createHash("sha256").update(JSON.stringify([event, dedupeKey, hook.id])).digest("hex")
      : randomUUID(),
    hookId: hook.id, event, body, attempts: 0, due, state: "pending",
  }));
  await atomicUpdate<Delivery[], null>(QUEUE, [], list => {
    const known = new Set(list.map(job => job.id));
    const added = jobs.filter(job => !known.has(job.id));
    if (!added.length) return { result: null };
    const inFlight = list.filter(job => job.state === "pending" || job.state === "sending");
    if (inFlight.length + added.length > 100 || Buffer.byteLength(JSON.stringify([...inFlight, ...added])) > 500000) {
      throw new Error("Webhook queue full");
    }
    const history = list.filter(job => job.state === "delivered" || job.state === "failed").slice(-100);
    return { next: [...inFlight, ...history, ...added], result: null };
  });
  return true;
}

export async function dispatchWebhook(event: WebhookEvent, payload: unknown): Promise<void> {
  if (await enqueueWebhook(event, payload)) await runWebhookQueue();
}

/** Send a sample delivery so the owner can confirm their endpoint works. */
export async function testWebhook(id: string): Promise<{ ok: boolean; status?: number }> {
  if (sandboxBlocks("deliver-webhook")) return { ok: false };
  const hook = (await listWebhooks()).find((h) => h.id === id);
  if (!hook) return { ok: false };
  const body = JSON.stringify({ event: "test", at: new Date().toISOString(), data: { message: "EdgePress test event" } });
  const status=await deliver(hook,"test",body,randomUUID());
  await persistResult(id,status);
  return {ok:status>=200&&status<300,status};
}

/** Pre-2.5 scheme (HMAC of the raw body only), sent alongside for receivers that have not migrated yet. */
