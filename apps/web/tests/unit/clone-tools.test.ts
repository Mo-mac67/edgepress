import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { assetUrls, crc32, writeZip } from "../../scripts/clone.mjs";
import { normalizeUrl, parseRobots, robotsAllows, sitemapUrls } from "@/lib/clone/robots.mjs";
import { CAPTURE_SCRIPT } from "@/lib/clone/capture-script.generated";
import { captureFromSnapshot, readClonePackage } from "@/lib/clone/package";
import { readZip } from "@/lib/zip-read";

const dir = mkdtempSync(join(tmpdir(), "ep-studio-"));
beforeAll(() => { process.env.EDGEPRESS_STORAGE = "fs"; process.env.DATA_DIR = dir; });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("clone command helpers", () => {
  it("keeps the server's copy of the capture script in step with the source", () => {
    expect(CAPTURE_SCRIPT).toBe(readFileSync("src/lib/clone/capture-script.js", "utf8"));
  });

  it("follows robots.txt like the big search engines", () => {
    const { rules, sitemaps } = parseRobots("User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /private/\nDisallow: /*.pdf$\nAllow: /private/open\n# note\nSitemap: https://a.example/sitemap.xml");
    expect(sitemaps).toEqual(["https://a.example/sitemap.xml"]);
    expect(robotsAllows(rules, "/")).toBe(true);
    expect(robotsAllows(rules, "/private/x")).toBe(false);
    expect(robotsAllows(rules, "/private/open/page")).toBe(true);
    expect(robotsAllows(rules, "/files/a.pdf")).toBe(false);
    expect(robotsAllows(rules, "/files/a.pdf?x")).toBe(true);
    expect(robotsAllows(parseRobots("User-agent: EdgePressClone\nDisallow: /\nUser-agent: *\nAllow: /").rules, "/a")).toBe(false);
  });

  it("reads sitemaps and normalises addresses", () => {
    expect(sitemapUrls("<urlset><url><loc> https://a.example/?a=1&amp;b=2 </loc></url></urlset>")).toEqual(["https://a.example/?a=1&b=2"]);
    expect(normalizeUrl("/about/index.html?utm_source=x&id=2#top", "https://a.example/")).toBe("https://a.example/about/?id=2");
  });

  it("writes ZIP files any unzip can read, with checksums", async () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    const zip = writeZip([{ name: "a.txt", data: "hello ".repeat(100) }, { name: "b/c.bin", data: new Uint8Array([1, 2, 3]), store: true }]);
    const files = await readZip(zip);
    expect(new TextDecoder().decode(files.get("a.txt"))).toBe("hello ".repeat(100));
    expect([...files.get("b/c.bin")!]).toEqual([1, 2, 3]);
  });

  it("lists every file a capture needs", () => {
    const cap = JSON.parse(readFileSync("tests/fixtures/clone-capture/pages/1.json", "utf8"));
    expect(assetUrls(cap)).toEqual(expect.arrayContaining(["http://localhost:8765/img/hero.png", "http://localhost:8765/fonts/bakery.woff2", "http://localhost:8765/img/logo.svg"]));
  });
});

describe("clone packages", () => {
  it("reads a package written by the clone command", async () => {
    const f = "tests/fixtures/clone-capture";
    const entries = [
      { name: "manifest.json", data: readFileSync(`${f}/manifest.json`, "utf8") },
      { name: "assets.json", data: readFileSync(`${f}/assets.json`, "utf8") },
      ...readdirSync(`${f}/pages`).map((n) => ({ name: `pages/${n}`, data: readFileSync(`${f}/pages/${n}`, "utf8") })),
      { name: "assets/1bfb71dedc60a3ad65ec16f0.svg", data: "<svg></svg>" },
    ];
    expect(statSync(`${f}/pages/1.json`).size).toBeGreaterThan(1000);
    const pkg = await readClonePackage(writeZip(entries));
    expect(pkg.pages.map((p) => p.path)).toEqual(["/", "/about.html"]);
    expect(pkg.assets.get("http://localhost:8765/img/logo.svg")).toBeTruthy();
    await expect(readClonePackage(writeZip([{ name: "manifest.json", data: "{}" }]))).rejects.toThrow(/not an EdgePress clone package/);
  });

  it("finds the capture inside a cloud snapshot", () => {
    const html = `<html><body><p>x</p><script type="application/json" id="__ep_capture">{"version":1,"t":"a\\u003c/script>b"}</script></body></html>`;
    expect(captureFromSnapshot(html)).toEqual({ version: 1, t: "a</script>b" });
    expect(() => captureFromSnapshot("<html></html>")).toThrow(/no capture/);
  });
});

describe("Studio jobs", () => {
  it("keeps a job, merges its results and logs in order", async () => {
    const { createJob, updateJob, addLog, getLogs, getJob, deleteJob } = await import("@/lib/clone-store");
    const job = await createJob({ kind: "clone", title: "Clone of a.example", source: "https://a.example" }, "super");
    await updateJob(job.id, { results: { pages: [{ n: 1, id: "p1", slug: "", title: "Home", home: true }] } });
    await updateJob(job.id, { results: { pages: [{ n: 2, id: "p2", slug: "about", title: "About" }], forms: ["f1"] }, usage: { aiCalls: 2 }, approvedHosts: ["CDN.a.example"] });
    await updateJob(job.id, { usage: { aiCalls: 1, browserSeconds: 30 }, status: "done" });
    const j = (await getJob(job.id))!;
    expect(j.results?.pages?.map((p) => p.n)).toEqual([1, 2]);
    expect(j.results?.forms).toEqual(["f1"]);
    expect(j.usage).toEqual({ aiCalls: 3, browserSeconds: 30 });
    expect(j.approvedHosts).toEqual(["cdn.a.example"]);
    await addLog(job.id, [{ level: "info", message: "one" }, { level: "warn", message: "two", data: { x: 1 } }]);
    await addLog(job.id, [{ level: "error", message: "three" }]);
    expect((await getLogs(job.id)).map((l) => [l.level, l.message])).toEqual([["info", "one"], ["warn", "two"], ["error", "three"]]);
    expect(await deleteJob(job.id)).toBe(true);
    expect(await getLogs(job.id)).toEqual([]);
  });
});
