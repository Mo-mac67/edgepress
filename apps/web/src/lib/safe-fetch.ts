import "server-only";
/** `approvedHosts`: hosts the owner approved for this one task (e.g. the media hosts of a WordPress export they
 *  confirmed), on top of EDGEPRESS_OUTBOUND_HOSTS. Every other check still applies. */
export async function safeFetch(input: string, init: RequestInit = {}, approvedHosts: string[] = []): Promise<Response> {
  const url = new URL(input);
  const allowed = [...(process.env.EDGEPRESS_OUTBOUND_HOSTS??"").split(","), ...approvedHosts].map(x=>x.trim().toLowerCase()).filter(Boolean);
  if (url.protocol!=="https:" || url.username || url.password || url.port || !allowed.includes(url.hostname.toLowerCase()) || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(url.hostname) || /^\d+(?:\.\d+){3}$/.test(url.hostname) || /(?:^|\.)(?:localhost|local|internal|lan|home|test|invalid)$/.test(url.hostname)) throw new Error(allowed.length ? `Outbound host ${url.hostname} is not approved: add it to EDGEPRESS_OUTBOUND_HOSTS` : "Outbound requests are disabled: set EDGEPRESS_OUTBOUND_HOSTS (comma-separated hostnames) to allow imports, webhooks and integrations");
  const res=await fetch(url,{...init,redirect:"error",signal:init.signal ? AbortSignal.any([init.signal,AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000)});
  const max=8*1024*1024;
  if(Number(res.headers.get("content-length"))>max){await res.body?.cancel();throw Error("Response too large");}
  if(!res.body)return res;
  const reader=res.body.getReader();const chunks:Uint8Array[]=[];let length=0;
  try {while(true){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>max){await reader.cancel();throw Error("Response too large");}chunks.push(value);}}finally{reader.releaseLock();}
  const bytes=new Uint8Array(length);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
  return new Response([204,205,304].includes(res.status)?null:bytes,{status:res.status,headers:res.headers});
}
