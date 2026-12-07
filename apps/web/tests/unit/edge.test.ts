import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { cacheable, hasValidSession, resetGenerationMemo, stagingOpenPath, withEdge } from "../../deploy/edge.mjs";

const SECRET = "s".repeat(40);
function sessionCookie(exp: number, secret = SECRET) {
  const payload = Buffer.from(JSON.stringify({ role: "super", subject: "owner", epoch: 0, exp, version: "x" })).toString("base64url");
  const sig = createHmac("sha256", secret).update("session:" + payload).digest("base64url");
  return `edgepress_session=${payload}.${sig}`;
}
const req = (path: string, headers: Record<string, string> = {}) => new Request(`https://site.test${path}`, { headers });

class MemCache {
  store = new Map<string, Response>();
  async match(r: Request) { const v = this.store.get(r.url); return v ? v.clone() : undefined; }
  async put(r: Request, res: Response) { this.store.set(r.url, res); }
}
function fakeDb(gen: { value: string }) {
  return { prepare: () => ({ bind: () => ({ first: async () => ({ value: JSON.stringify({ gen: gen.value }) }) }) }) };
}
function ctx() { const jobs: Promise<unknown>[] = []; return { waitUntil: (p: Promise<unknown>) => jobs.push(p), done: () => Promise.all(jobs) }; }

describe("staging lock", () => {
  it("accepts only an unexpired session this site signed", async () => {
    expect(await hasValidSession(req("/", { cookie: sessionCookie(Date.now() + 60_000) }), SECRET)).toBe(true);
    expect(await hasValidSession(req("/", { cookie: sessionCookie(Date.now() - 1) }), SECRET)).toBe(false);
    expect(await hasValidSession(req("/", { cookie: sessionCookie(Date.now() + 60_000, "o".repeat(40)) }), SECRET)).toBe(false);
    expect(await hasValidSession(req("/", { cookie: "edgepress_session=forged.value" }), SECRET)).toBe(false);
  });
  it("shows the sign-in page to everyone else, but keeps the admin and its APIs reachable", async () => {
    const app = async () => new Response("<h1>site</h1>", { headers: { "content-type": "text/html" } });
    const fetch = withEdge(app, { cache: new MemCache() });
    const env = { EDGEPRESS_STAGING: "1", ADMIN_SECRET: SECRET };
    const anon = await fetch(req("/en/about"), env, ctx());
    expect(anon.status).toBe(401);
    expect(await anon.text()).toContain("Private staging site");
    expect((await fetch(req("/api/content/books"), env, ctx())).status).toBe(401);
    expect((await fetch(req("/en/admin"), env, ctx())).status).toBe(200);
    expect(stagingOpenPath("/api/admin/login")).toBe(true);
    const signedIn = await fetch(req("/en/about", { cookie: sessionCookie(Date.now() + 60_000) }), env, ctx());
    expect(signedIn.status).toBe(200);
    expect(signedIn.headers.get("x-robots-tag")).toContain("noindex");
  });
});

describe("edge page cache", () => {
  it("shares pages between anonymous visitors only", () => {
    expect(cacheable(req("/en/about"))).toBe(true);
    expect(cacheable(req("/en/about?preview=x"))).toBe(false);
    expect(cacheable(req("/en/admin"))).toBe(false);
    expect(cacheable(req("/api/content/x"))).toBe(false);
    expect(cacheable(req("/en/about", { cookie: sessionCookie(Date.now() + 1) }))).toBe(false);
    expect(cacheable(req("/en/about", { cookie: "ep_abv=home.1" }))).toBe(false);
    expect(cacheable(req("/en/about", { cookie: "_ga=1" }))).toBe(true);
  });
  it("serves from cache until the content changes", async () => {
    resetGenerationMemo();
    let renders = 0;
    const app = async () => { renders++; return new Response(`<p>render ${renders}</p>`, { headers: { "content-type": "text/html" } }); };
    const cache = new MemCache();
    const gen = { value: "1" };
    const fetch = withEdge(app, { cache });
    const env = { APP_DB: fakeDb(gen) };
    let c = ctx();
    expect(await (await fetch(req("/en/about"), env, c)).text()).toBe("<p>render 1</p>");
    await c.done();
    const hit = await fetch(req("/en/about"), env, ctx());
    expect(hit.headers.get("x-edgepress-cache")).toBe("HIT");
    expect(await hit.text()).toBe("<p>render 1</p>");
    gen.value = "2"; resetGenerationMemo(); // a publish
    c = ctx();
    expect(await (await fetch(req("/en/about"), env, c)).text()).toBe("<p>render 2</p>");
    await c.done();
    expect(renders).toBe(2);
  });
  it("never stores A/B pages, errors or responses that set cookies", async () => {
    resetGenerationMemo();
    const cache = new MemCache();
    const env = { APP_DB: fakeDb({ value: "9" }) };
    const run = async (res: () => Response) => { const c = ctx(); await withEdge(async () => res(), { cache })(req("/en/x"), env, c); await c.done(); };
    await run(() => new Response('<span hidden data-ep-nocache=""></span>', { headers: { "content-type": "text/html" } }));
    await run(() => new Response("nope", { status: 404, headers: { "content-type": "text/html" } }));
    await run(() => new Response("<p>x</p>", { headers: { "content-type": "text/html", "set-cookie": "a=1" } }));
    expect(cache.store.size).toBe(0);
  });
});
