import { afterEach, describe, expect, it, vi } from "vitest";
const dns = globalThis as { __epDnsAnswer?: string };
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { OutboundNotApproved, approvedFrom, isPrivateAddress, safeFetch } from "@/lib/safe-fetch";

describe("outbound requests (3.8)", () => {
  afterEach(() => { delete dns.__epDnsAnswer; vi.unstubAllGlobals(); });

  it("knows private, loopback and link-local addresses", () => {
    for (const ip of ["10.1.2.3", "127.0.0.1", "169.254.169.254", "172.20.0.1", "192.168.1.1", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"]) expect(isPrivateAddress(ip)).toBe(true);
    for (const ip of ["203.0.113.10", "8.8.8.8", "172.32.0.1", "2606:4700::1111"]) expect(isPrivateAddress(ip)).toBe(false);
  });

  it("refuses an approved name that points into the server's own network", async () => {
    const fetchMock = vi.fn(async () => new Response("ok"));
    vi.stubGlobal("fetch", fetchMock);
    dns.__epDnsAnswer = "192.168.0.10";
    await expect(safeFetch("https://intranet.example.com/", {}, ["intranet.example.com"])).rejects.toThrow(/private network address/);
    expect(fetchMock).not.toHaveBeenCalled();
    delete dns.__epDnsAnswer;
    expect(await (await safeFetch("https://intranet.example.com/", {}, ["intranet.example.com"])).text()).toBe("ok");
  });

  it("still needs the host to be approved", async () => {
    await expect(safeFetch("https://other.example.com/", {}, [])).rejects.toThrow(/EDGEPRESS_OUTBOUND_HOSTS/);
  });
});

describe("outbound requests: redirects (3.8.4)", () => {
  afterEach(() => { delete dns.__epDnsAnswer; vi.unstubAllGlobals(); });
  const hop = (to: string, status = 301) => new Response(null, { status, headers: { location: to } });

  it("never asks the runtime to refuse redirects (Cloudflare Workers reject that), and follows them itself", async () => {
    const calls: { url: string; redirect?: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: URL, init: RequestInit) => {
      calls.push({ url: String(u), redirect: init.redirect });
      if (calls.length === 1) return hop("https://example.com/about");     // www → bare name
      if (calls.length === 2) return hop("/about/", 308);                   // relative
      return new Response("<h1>About</h1>");
    }));
    const res = await safeFetch("https://www.example.com/about", {}, ["www.example.com"]);
    expect(await res.text()).toBe("<h1>About</h1>");
    expect(calls.map((c) => c.url)).toEqual(["https://www.example.com/about", "https://example.com/about", "https://example.com/about/"]);
    expect(calls.every((c) => c.redirect === "manual")).toBe(true);
  });

  it("asks for approval of a host a redirect leads to, and refuses unsafe targets", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => hop("https://cdn.other.net/page")));
    const err = await safeFetch("https://shop.example.com/", {}, ["shop.example.com"]).catch((e) => e);
    expect(err).toBeInstanceOf(OutboundNotApproved);
    expect(err.host).toBe("cdn.other.net");
    vi.stubGlobal("fetch", vi.fn(async () => hop("http://169.254.169.254/latest")));
    await expect(safeFetch("https://shop.example.com/", {}, ["shop.example.com"])).rejects.toThrow(/public https/);
    vi.stubGlobal("fetch", vi.fn(async () => hop("https://shop.example.com/again")));
    await expect(safeFetch("https://shop.example.com/", {}, ["shop.example.com"])).rejects.toThrow(/Too many redirects/);
    vi.stubGlobal("fetch", vi.fn(async () => hop("https://shop.example.com/elsewhere", 307)));
    await expect(safeFetch("https://shop.example.com/hook", { method: "POST", body: "x" }, ["shop.example.com"])).rejects.toThrow(/redirected the request/);
  });

  it("reads approved hosts from a request", () => {
    expect(approvedFrom({ approveHosts: ["WWW.Example.com", "bad host", 3, "cdn.example.net"] })).toEqual(["www.example.com", "cdn.example.net"]);
    expect(approvedFrom({ approveHost: "example.com" })).toEqual(["example.com"]);
    expect(approvedFrom({})).toEqual([]);
  });

  it("no source asks fetch for redirect: \"error\" (unsupported on Cloudflare Workers)", () => {
    const roots = [join(__dirname, "../../src"), join(__dirname, "../../../../packages")];
    const bad: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === "node_modules" || name.startsWith(".")) continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx|mjs|js)$/.test(name) && /redirect:\s*["']error["']/.test(readFileSync(p, "utf8"))) bad.push(p);
      }
    };
    roots.forEach(walk);
    expect(bad).toEqual([]);
  });
});
