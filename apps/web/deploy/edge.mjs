// Runs in front of the app on Cloudflare (see edgepress-worker.mjs):
//
// 1. Staging lock. A staging copy (EDGEPRESS_STAGING=1) answers only to people signed in to its admin. Everyone
//    else gets a small sign-in page. The session cookie is checked here by its signature and expiry (no database
//    query); the app checks it fully as usual.
// 2. Page cache. Published pages are kept in Cloudflare's edge cache for anonymous visitors and served without
//    rendering. Any content change bumps a generation number that is part of the cache key, so a publish shows
//    at once. Cached copies also expire after 10 minutes (covers scheduled publishing).
//    Note: every visit still counts as one Worker request; the cache saves CPU time and database queries.

export const SESSION_COOKIE = "edgepress_session";
export const GENERATION_KEY = "site-generation.json";
const TTL = 600;
const GEN_MEMO_MS = 1000;

const enc = new TextEncoder();
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function cookie(header, name) {
  const m = new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(header || "");
  return m ? m[1] : null;
}
function constantTimeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** True when the request carries an admin session this site issued that has not expired. */
export async function hasValidSession(request, secret) {
  const value = cookie(request.headers.get("cookie"), SESSION_COOKIE);
  if (!value || !secret || secret.length < 32 || value.length > 2048) return false;
  const [payload, sig, extra] = decodeURIComponent(value).split(".");
  if (!payload || !sig || extra) return false;
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = b64url(await crypto.subtle.sign("HMAC", key, enc.encode("session:" + payload)));
  if (!constantTimeEqual(mac, sig)) return false;
  try {
    const data = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    return Number.isFinite(data.exp) && data.exp > Date.now();
  } catch {
    return false;
  }
}

/** Paths a signed-out visitor may still reach on a staging copy: the admin sign-in and setup, the APIs that
 *  check their own credentials, scheduled jobs (secret-protected) and static files. */
export function stagingOpenPath(pathname) {
  return /^\/(_next|static)\//.test(pathname)
    || /^\/[a-z]{2}(-[a-z]{2})?\/admin(\/|$)/i.test(pathname)
    || /^\/api\/(admin|cron|setup|health)(\/|$)/.test(pathname)
    // 4.1: Stripe's signed reports (a staging copy can run Stripe in test mode); the signature is checked there.
    || pathname === "/api/pay/webhook"
    || /^\/[^/]+\.(css|js|mjs|map|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|txt)$/i.test(pathname);
}

export function stagingPage() {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Private staging site</title>
<style>body{font:16px/1.5 system-ui,sans-serif;background:#f4f4f5;color:#18181b;display:grid;place-items:center;min-height:100vh;margin:0}main{background:#fff;padding:32px;border-radius:12px;box-shadow:0 2px 12px rgba(0,0,0,.08);width:min(360px,90vw)}h1{font-size:20px;margin:0 0 4px}p{color:#52525b;font-size:14px;margin:0 0 20px}label{display:block;font-size:13px;margin:12px 0 4px}input{width:100%;box-sizing:border-box;padding:9px 10px;border:1px solid #d4d4d8;border-radius:8px;font:inherit}button{margin-top:18px;width:100%;padding:10px;border:0;border-radius:8px;background:#7c3aed;color:#fff;font:600 15px system-ui}#e{color:#b91c1c;font-size:14px;min-height:20px;margin-top:10px}#c{display:none}</style></head>
<body><main><h1>Private staging site</h1><p>This copy is only for the site's team. Sign in with your admin account.</p>
<form id="f"><label for="u">Username (team members)</label><input id="u" autocomplete="username"><label for="p">Password</label><input id="p" type="password" autocomplete="current-password" required><div id="c"><label for="k">Authenticator code</label><input id="k" inputmode="numeric" autocomplete="one-time-code"></div><button>Sign in</button><div id="e" role="alert"></div></form></main>
<script>document.getElementById("f").addEventListener("submit",async function(ev){ev.preventDefault();var e=document.getElementById("e");e.textContent="";var b={username:document.getElementById("u").value||undefined,password:document.getElementById("p").value,code:document.getElementById("k").value||undefined};try{var r=await fetch("/api/admin/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(b)});var d=await r.json().catch(function(){return{}});if(d.needsCode){document.getElementById("c").style.display="block";if(!b.code)return}if(r.ok&&d.ok){location.reload();return}e.textContent=d.error||"Sign-in failed"}catch(x){e.textContent="Sign-in failed"}});</script></body></html>`;
  return new Response(html, { status: 401, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } });
}

/** A visitor page that can be shared between anonymous visitors. */
export function cacheable(request) {
  if (request.method !== "GET") return false;
  const url = new URL(request.url);
  if (url.search) return false; // previews, search, filters, tracking parameters: always fresh
  if (/^\/(api|_next|static)\//.test(url.pathname) || /\/admin(\/|$)/.test(url.pathname)) return false;
  if (/\.[a-z0-9]{2,5}$/i.test(url.pathname)) return false; // files are cached by their own rules
  const cookies = request.headers.get("cookie") || "";
  // Signed-in admins and members, and visitors in an A/B test, see their own version.
  if (/(?:^|;\s*)(edgepress_session|ep_site_session|ep_abv)=/.test(cookies)) return false;
  return true;
}

let memo = { at: 0, gen: null };
/** Content generation (bumped by the app on every content change), memoized for a few seconds per isolate. */
export async function generation(env) {
  if (!env.APP_DB) return null;
  if (Date.now() - memo.at < GEN_MEMO_MS) return memo.gen;
  try {
    const row = await env.APP_DB.prepare("SELECT value FROM edgepress_docs WHERE key=?").bind(GENERATION_KEY).first();
    const gen = row ? String(JSON.parse(row.value).gen ?? "0") : "0";
    memo = { at: Date.now(), gen };
    return gen;
  } catch {
    return null; // no cache rather than a stale one
  }
}
export function resetGenerationMemo() { memo = { at: 0, gen: null }; }

/** Wraps the app's fetch with the staging lock and the page cache. */
export function withEdge(appFetch, deps = {}) {
  const cache = () => deps.cache ?? (typeof caches !== "undefined" ? caches.default : null);
  return async function fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (env.EDGEPRESS_STAGING === "1") {
      if (!stagingOpenPath(url.pathname) && !(await hasValidSession(request, env.ADMIN_SECRET))) return stagingPage();
      const res = await appFetch(request, env, ctx);
      const out = new Response(res.body, res);
      out.headers.set("x-robots-tag", "noindex, nofollow");
      return out;
    }
    const store = cache();
    // 4.1: a change made through this isolate (an approval, a publish) is seen by its next page at once.
    if (request.method !== "GET" && request.method !== "HEAD") {
      const res = await appFetch(request, env, ctx);
      if (res.status < 400) resetGenerationMemo();
      return res;
    }
    if (env.EDGEPRESS_EDGE_CACHE === "0" || !store || !cacheable(request)) return appFetch(request, env, ctx);
    const gen = await generation(env);
    if (gen === null) return appFetch(request, env, ctx);
    // Same origin as the site (the edge cache is per domain; on workers.dev it is unavailable and simply misses).
    const key = new Request(`${url.origin}/__edgepress_cache/${gen}${url.pathname}`, { method: "GET" });
    const hit = await store.match(key);
    if (hit) {
      const res = new Response(hit.body, hit);
      res.headers.set("cache-control", "private, no-cache");
      res.headers.set("x-edgepress-cache", "HIT");
      return res;
    }
    const res = await appFetch(request, env, ctx);
    const type = res.headers.get("content-type") || "";
    if (res.status !== 200 || !type.includes("text/html") || res.headers.has("set-cookie")) return res;
    const [forVisitor, forCache] = res.body ? res.body.tee() : [null, null];
    ctx.waitUntil((async () => {
      const html = forCache ? await new Response(forCache).text() : "";
      if (html.includes("data-ep-nocache")) return; // page asked not to be shared (an A/B test)
      const headers = new Headers(res.headers);
      headers.set("cache-control", `public, max-age=${TTL}`);
      await store.put(key, new Response(html, { status: 200, headers }));
    })().catch(() => {}));
    const out = new Response(forVisitor, res);
    out.headers.set("x-edgepress-cache", "MISS");
    return out;
  };
}
