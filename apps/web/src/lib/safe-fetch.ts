import "server-only";

/** True for loopback, private, link-local, carrier-grade NAT and other non-public addresses (IPv4 and IPv6). */
export function isPrivateAddress(ip: string): boolean {
  const v = ip.toLowerCase().replace(/^::ffff:/, "");
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(v);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  return v === "::" || v === "::1" || /^f[cd]/.test(v) || /^fe[89ab]/.test(v);
}

/**
 * 3.8: on a self-hosted Node server, an approved host name must not lead to the server's own network (a name
 * that resolves to 10.x, 192.168.x, localhost…). Cloudflare Workers cannot reach private networks, so the check
 * runs only under Node.
 */
async function assertPublicAddress(host: string): Promise<void> {
  const workers = typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";
  if (workers || typeof process === "undefined" || process.release?.name !== "node") return;
  let addresses: { address: string }[];
  try {
    const { lookup } = await import("node:dns/promises");
    addresses = await lookup(host, { all: true });
  } catch {
    throw new Error(`Could not find the address of ${host}`);
  }
  if (addresses.some((a) => isPrivateAddress(a.address))) throw new Error(`${host} points to a private network address: EdgePress does not fetch from there`);
}
/** An address EdgePress may not fetch from yet: the owner can approve `host` for this one task. */
export class OutboundNotApproved extends Error {
  constructor(readonly host: string, message: string) { super(message); this.name = "OutboundNotApproved"; }
}
/** The same site with and without "www." counts as one approved host (example.com ↔ www.example.com). */
function hostAllowed(host: string, allowed: string[]): boolean {
  const h = host.toLowerCase();
  return allowed.includes(h) || allowed.includes(h.startsWith("www.") ? h.slice(4) : `www.${h}`);
}
function checkUrl(url: URL, allowed: string[]): void {
  if (url.protocol !== "https:" || url.username || url.password || url.port || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(url.hostname) || /^\d+(?:\.\d+){3}$/.test(url.hostname) || /(?:^|\.)(?:localhost|local|internal|lan|home|test|invalid)$/.test(url.hostname)) throw new Error(`EdgePress only reads public https addresses (${url.hostname})`);
  if (!hostAllowed(url.hostname, allowed)) throw new OutboundNotApproved(url.hostname, allowed.length ? `Outbound host ${url.hostname} is not approved: add it to EDGEPRESS_OUTBOUND_HOSTS` : "Outbound requests are disabled: set EDGEPRESS_OUTBOUND_HOSTS (comma-separated hostnames) to allow imports, webhooks and integrations");
}
/** Host names an owner approved in a request (`approveHosts` list, or the older single `approveHost`). */
export function approvedFrom(body: { approveHosts?: unknown; approveHost?: unknown }): string[] {
  const list = Array.isArray(body.approveHosts) ? body.approveHosts : body.approveHost !== undefined ? [body.approveHost] : [];
  return list.filter((h): h is string => typeof h === "string" && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(h)).map((h) => h.toLowerCase()).slice(0, 8);
}

/** Headers without anything that authenticates the request (sent only to the site they were meant for). */
export function withoutCredentials(h: Headers): Headers {
  const out = new Headers(h);
  for (const name of [...out.keys()]) if (/^(authorization|proxy-authorization|cookie)$|(^|-)(api-?key|auth|token|secret|signature|session)(-|$)/i.test(name)) out.delete(name);
  return out;
}

/** `approvedHosts`: hosts the owner approved for this one task (e.g. the media hosts of a WordPress export they
 *  confirmed), on top of EDGEPRESS_OUTBOUND_HOSTS. Every other check still applies.
 *  3.8.4: redirects are followed here, one at a time (at most 5), and every address they lead to passes the same
 *  checks. (Cloudflare Workers refuse the "error" redirect mode, which made every outbound request fail there.) Only GET
 *  and HEAD requests follow a redirect; any other request is refused rather than re-sent somewhere else. */
export async function safeFetch(input: string, init: RequestInit = {}, approvedHosts: string[] = []): Promise<Response> {
  let url = new URL(input);
  const allowed = [...(process.env.EDGEPRESS_OUTBOUND_HOSTS??"").split(","), ...approvedHosts].map(x=>x.trim().toLowerCase()).filter(Boolean);
  const signal = init.signal ? AbortSignal.any([init.signal,AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000);
  let res: Response;
  let headers = new Headers(init.headers);
  for (let hop = 0; ; hop++) {
    checkUrl(url, allowed);
    await assertPublicAddress(url.hostname);
    res = await fetch(url, { ...init, headers, redirect: "manual", signal });
    const location = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!location) break;
    await res.body?.cancel();
    if (hop >= 5) throw new Error("Too many redirects");
    const next = new URL(location, url);
    if (init.method && !/^(GET|HEAD)$/i.test(init.method)) throw new Error(`${url.hostname} redirected the request to ${next.hostname}`);
    // 4.1: credentials meant for one site never follow a redirect to another (as browsers do).
    if (next.origin !== url.origin) headers = withoutCredentials(headers);
    url = next;
  }
  const max=8*1024*1024;
  if(Number(res.headers.get("content-length"))>max){await res.body?.cancel();throw Error("Response too large");}
  if(!res.body)return res;
  const reader=res.body.getReader();const chunks:Uint8Array[]=[];let length=0;
  try {while(true){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>max){await reader.cancel();throw Error("Response too large");}chunks.push(value);}}finally{reader.releaseLock();}
  const bytes=new Uint8Array(length);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
  return new Response([204,205,304].includes(res.status)?null:bytes,{status:res.status,headers:res.headers});
}
