"use client";

import { useEffect, useMemo, useState } from "react";
import { Icon } from "../AdminIcon";
import { useAdminUI } from "../ui";
import type { Locale } from "@/i18n/config";
import type { ThemeSettings } from "@/lib/cms-types";
import type { ClonePackage, CloneMode } from "@/lib/clone/types";
import type { ClonePlan } from "@/lib/clone/plan";

const t = (s: string) => s; // admin catalog marker
type Step = "source" | "capturing" | "review" | "applying" | "done";
type Done = Awaited<ReturnType<typeof import("@/lib/clone/apply").applyPlan>>;

const post = async <T,>(url: string, body: unknown): Promise<T> => {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(d.error || `HTTP ${res.status}`), { data: d, status: res.status });
  return d as T;
};
const hostOf = (u: string) => { try { return new URL(u).hostname.toLowerCase(); } catch { return ""; } };

/**
 * AI Studio › Clone a site (3.8). Two ways in, both ending in the same review: a package from the clone command
 * (free: the work happens on your computer) or a cloud capture with your own Cloudflare Browser Run (counts toward
 * its allowance, estimated first). Nothing goes live: pages arrive as drafts, the design as a draft.
 */
export function CloneWizard({ locale, locales, aiReady, onJob }: { locale: Locale; locales: string[]; aiReady: boolean; onJob: (id: string) => void }) {
  const ui = useAdminUI();
  const [step, setStep] = useState<Step>("source");
  const [agree, setAgree] = useState(false);
  const [pkg, setPkg] = useState<ClonePackage | null>(null);
  const [jobId, setJobId] = useState("");
  const [lang, setLang] = useState<string>(locale);
  const [mode, setMode] = useState<CloneMode>("smart");
  const [useAi, setUseAi] = useState(false);
  const [replace, setReplace] = useState(true);
  /** 3.9: a ready-made template (its look becomes the site's design; its pages are drafts). */
  const [template, setTemplate] = useState(false);
  const [reading, setReading] = useState("");
  const [pageModes, setPageModes] = useState<Record<number, CloneMode>>({});
  const [include, setInclude] = useState<number[] | null>(null);
  const [base, setBase] = useState<ThemeSettings | null>(null);
  const [existing, setExisting] = useState<string[]>([]);
  const [plan, setPlan] = useState<ClonePlan | null>(null);
  const [coverage, setCoverage] = useState<Record<number, number>>({});
  const [progress, setProgress] = useState<{ step: string; done: number; total: number } | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [result, setResult] = useState<Done | null>(null);
  const [cloudUrl, setCloudUrl] = useState("");
  const [cloudPages, setCloudPages] = useState(5);
  const [cloud, setCloud] = useState<{ accountId: string; token: string } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/admin/theme").then((r) => r.json()).then((d) => setBase(d.theme)).catch(() => {});
    fetch("/api/admin/pages").then((r) => r.json()).then((d) => setExisting((d.pages ?? []).filter((p: { trashed?: boolean }) => !p.trashed).map((p: { slug: string }) => p.slug))).catch(() => {});
    fetch("/api/admin/studio/settings").then((r) => r.json()).then((d) => setCloud(d.browserRun ?? null)).catch(() => {});
  }, []);

  // The plan is rebuilt whenever an option changes (pure, in the browser).
  useEffect(() => {
    if (!pkg || !base) return;
    let alive = true;
    (async () => {
      const [{ planClone }, { verifyPage }] = await Promise.all([import("@/lib/clone/plan"), import("@/lib/clone/verify")]);
      const p = planClone(pkg, { locale: lang, mode, base, existingSlugs: existing, pageModes, include: include ?? undefined, replaceExisting: replace, template });
      if (!alive) return;
      setPlan(p);
      setCoverage(Object.fromEntries(p.pages.map((pp) => [pp.n, verifyPage(pkg.pages.find((x) => x.n === pp.n)!.capture, pp).textCoverage])));
    })().catch((e) => setError((e as Error).message));
    return () => { alive = false; };
  }, [pkg, base, lang, mode, pageModes, include, existing, replace, template]);

  const say = (s: string) => setLines((l) => [...l.slice(-200), `${new Date().toLocaleTimeString()} · ${s}`]);

  async function newJob(source: string, title: string): Promise<string> {
    const d = await post<{ job: { id: string } }>("/api/admin/studio/jobs", { action: "create", kind: "clone", title, source, mode, locale: lang });
    setJobId(d.job.id);
    onJob(d.job.id);
    return d.job.id;
  }

  async function loadPackage(file: File) {
    setError("");
    try {
      const { readClonePackage } = await import("@/lib/clone/package");
      const p = await readClonePackage(new Uint8Array(await file.arrayBuffer()));
      const pageLang = (p.pages[0].capture.meta.lang || "").slice(0, 2).toLowerCase();
      if (locales.includes(pageLang)) setLang(pageLang);
      setPkg(p);
      const id = await newJob(p.source, `Clone of ${hostOf(p.source)}`);
      await post("/api/admin/studio/jobs", { action: "log", id, entries: [{ level: "info", message: `Package read: ${p.pages.length} page(s), ${p.assets.size} file(s), captured ${p.createdAt || "earlier"}${p.login ? " (signed in)" : ""}` }, ...p.skipped.slice(0, 40).map((s) => ({ level: "warn", message: `Not captured: ${s.url}: ${s.reason}` }))] });
      setStep("review");
    } catch (e) { setError((e as Error).message); }
  }

  /** 3.9: a website template (ZIP of HTML pages, CSS, pictures, fonts), read here in the browser. */
  async function loadTemplate(file: File) {
    setError("");
    setReading(t("Reading the template…"));
    try {
      const { templatePackage } = await import("@/lib/clone/template");
      const p = await templatePackage(new Uint8Array(await file.arrayBuffer()), file.name, (n, total) => setReading(`${t("Reading the template…")} ${Math.min(n + 1, total)}/${total}`));
      setTemplate(true);
      setReplace(false);
      setPkg(p);
      const name = file.name.replace(/\.zip$/i, "");
      const id = await newJob(p.source, `Template: ${name}`.slice(0, 80));
      await post("/api/admin/studio/jobs", { action: "log", id, entries: [{ level: "info", message: `Template read: ${p.pages.length} page(s), ${p.assets.size} file(s)` }, ...p.skipped.slice(0, 40).map((s) => ({ level: "warn" as const, message: `${s.url}: ${s.reason}` }))] });
      setStep("review");
    } catch (e) { setError((e as Error).message); }
    finally { setReading(""); }
  }

  /** Cloud capture: page by page through the site's own links, each one estimated beforehand. */
  async function captureInCloud() {
    setError("");
    let start: URL;
    try { start = new URL(/^https?:\/\//.test(cloudUrl) ? cloudUrl : `https://${cloudUrl}`); } catch { setError(t("Type the site's address, e.g. https://old-site.com")); return; }
    const minutes = Math.ceil((cloudPages * 12) / 60);
    const ok = await ui.confirm({
      title: t("Capture in the cloud?"),
      message: `${t("Cloudflare Browser Run opens each page in a browser on your account.")} ${cloudPages} ${t("page(s) take about")} ${minutes} ${t("minute(s) of browser time. The free plan includes 10 minutes a day; on the paid plan, 10 hours a month are included and extra time costs about $0.09 an hour. EdgePress will also read pictures from")} ${start.hostname}.`,
      confirmLabel: t("Capture"),
    });
    if (!ok) return;
    setStep("capturing");
    try {
      const id = await newJob(start.origin, `Clone of ${start.hostname} (cloud)`);
      const hosts = [start.hostname, start.hostname.startsWith("www.") ? start.hostname.slice(4) : `www.${start.hostname}`];
      await post("/api/admin/studio/jobs", { action: "update", id, patch: { approvedHosts: hosts } });
      const { captureFromSnapshot } = await import("@/lib/clone/package");
      const { normalizeUrl } = await import("@/lib/clone/robots.mjs");
      const queue = [normalizeUrl(start.href)], seen = new Set(queue), pages: ClonePackage["pages"] = [], skipped: ClonePackage["skipped"] = [];
      let browserMs = 0;
      while (queue.length && pages.length < cloudPages) {
        const url = queue.shift()!;
        say(`${t("Reading")} ${url}`);
        const res = await fetch("/api/admin/studio/clone/capture", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jobId: id, url }) });
        browserMs += Number(res.headers.get("X-Browser-Ms-Used")) || 0;
        const d = await res.json().catch(() => ({}));
        if (!res.ok || d.success === false) { skipped.push({ url, reason: d.error || d.errors?.[0]?.message || `HTTP ${res.status}` }); if (d.setup) throw new Error(d.error); continue; }
        try {
          const capture = captureFromSnapshot(String(d.result?.content ?? ""));
          const shot = d.result?.screenshot ? Uint8Array.from(atob(d.result.screenshot), (c) => c.charCodeAt(0)) : undefined;
          pages.push({ n: pages.length + 1, url, path: new URL(url).pathname, title: capture.meta.title, capture, shots: { desktop: shot } });
          for (const l of capture.links) { const u = normalizeUrl(l, url); if (u && hostOf(u).replace(/^www\./, "") === start.hostname.replace(/^www\./, "") && !seen.has(u)) { seen.add(u); queue.push(u); } }
        } catch (e) { skipped.push({ url, reason: (e as Error).message }); }
      }
      if (!pages.length) throw new Error(skipped[0]?.reason || t("No page could be read"));
      await post("/api/admin/studio/jobs", { action: "update", id, patch: { usage: { browserSeconds: Math.round(browserMs / 1000) } } });
      await post("/api/admin/studio/jobs", { action: "log", id, entries: [{ level: "info", message: `Cloud capture: ${pages.length} page(s)${browserMs ? `, ${Math.round(browserMs / 1000)} s of browser time` : ""}` }, ...skipped.map((s) => ({ level: "warn", message: `Not captured: ${s.url}: ${s.reason}` }))] });
      setPkg({ source: start.origin, startUrl: start.href, createdAt: new Date().toISOString(), login: false, pages, assets: new Map(), skipped });
      setStep("review");
    } catch (e) { setError((e as Error).message); setStep("source"); }
  }

  async function apply() {
    if (!plan || !pkg || !jobId) return;
    // Pictures the package does not hold are downloaded by the server, from hosts approved for this job.
    const missing = [...new Set(plan.assets.filter((u) => !pkg.assets.has(u)).map(hostOf).filter(Boolean))];
    let approvedMissing = false;
    if (missing.length) {
      const ok = approvedMissing = await ui.confirm({ title: t("Download pictures from these sites?"), message: `${t("The pages use pictures and fonts kept on")} ${missing.slice(0, 8).join(", ")}${missing.length > 8 ? "…" : ""}. ${t("EdgePress will copy them into your Media library (only for this job). Without them, the pages keep pointing at the old addresses.")}`, confirmLabel: t("Allow and copy"), cancelLabel: t("Keep the old addresses") });
      if (ok) await post("/api/admin/studio/jobs", { action: "update", id: jobId, patch: { approvedHosts: missing } });
    }
    const work: ClonePlan = missing.length && !approvedMissing ? { ...plan, assets: plan.assets.filter((u) => pkg.assets.has(u)) } : plan;
    setStep("applying");
    const { JobLog, uploadAssets, aiPass, applyPlan } = await import("@/lib/clone/apply");
    const log = new JobLog(jobId);
    const progressFn = (s: string, done: number, total: number) => setProgress({ step: s, done, total });
    try {
      await post("/api/admin/studio/jobs", { action: "update", id: jobId, patch: { status: "applying" } });
      say(t("Copying pictures and fonts…"));
      const logoSvg = pkg.pages[0].capture.header?.logo?.svg;
      const files = await uploadAssets(work, pkg, jobId, log, progressFn, logoSvg && !pkg.pages[0].capture.header?.logo?.src ? logoSvg : undefined);
      if (useAi && aiReady && mode !== "exact") { say(t("The AI is rebuilding sections the rules could not match…")); const n = await aiPass(work, pkg, jobId, log, progressFn); say(`${n} ${t("section(s) rebuilt by the AI")}`); }
      say(t("Creating forms, pages, the design draft and redirects…"));
      const res = await applyPlan(work, files, jobId, log, progressFn);
      const pagesResult = res.pages.map((p) => ({ n: p.n, id: p.id, slug: p.slug, title: p.title, home: p.home, coverage: coverage[p.n] }));
      await post("/api/admin/studio/jobs", { action: "update", id: jobId, patch: { status: res.errors ? "failed" : "done", results: { pages: pagesResult, forms: res.forms }, notes: [...work.notes, ...work.pages.flatMap((p) => p.sections.flatMap((s) => s.notes)).slice(0, 30)] } });
      setResult(res);
      setStep("done");
    } catch (e) {
      log.add("error", (e as Error).message);
      await log.flush();
      await post("/api/admin/studio/jobs", { action: "update", id: jobId, patch: { status: "failed" } }).catch(() => {});
      setError((e as Error).message);
      setStep("review");
    }
  }

  function downloadReport() {
    if (!plan) return;
    const report = { source: plan.source, locale: plan.locale, createdAt: new Date().toISOString(), brandName: plan.brandName, notes: plan.notes, redirects: plan.redirects, pages: plan.pages.map((p) => ({ path: p.path, slug: p.slug, home: p.home, title: p.title, coverage: coverage[p.n], sections: p.sections })), result };
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
    a.download = `clone-report-${hostOf(plan.source)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }

  const kinds = useMemo(() => (plan ? plan.pages.map((p) => ({ n: p.n, native: p.sections.filter((s) => !s.exact).length, exact: p.sections.filter((s) => s.exact).length })) : []), [plan]);

  if (step === "source" || step === "capturing") return (
    <div className="space-y-4">
      <div className="card border-amber-300 bg-amber-50/60 p-4 text-sm">
        <p className="font-semibold text-ink">{t("Before you start")}</p>
        <ul className="mt-1 list-disc space-y-0.5 ps-5 text-ink-soft">
          <li>{t("Clone only a site you own or have the right to copy (your old site, a client's site with permission, a template you bought). You are responsible for how you use what is copied.")}</li>
          <li>{t("Text and pictures are copied as they are. Scripts, trackers and the site's form destinations are not. Sign-in and payment forms are never recreated as working forms.")}</li>
          <li>{t("Nothing goes live: pages arrive as drafts (your home page gets a working copy), the design waits in Appearance.")}</li>
        </ul>
        <label className="mt-3 flex items-center gap-2 font-medium text-ink"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> {t("I have the right to copy this site")}</label>
      </div>
      <section className="card min-w-0 border-accent/40 p-5">
        <h3 className="flex items-center gap-2 font-display font-bold text-brand"><Icon name="mockup" size={18} />{t("Use a ready-made template")}</h3>
        <p className="mt-1 text-sm text-ink-soft">{t("A website template as a ZIP (HTML pages with their CSS, pictures and fonts, e.g. one you bought). Its look becomes your whole site's design: colours, fonts, corners, buttons, page width, header layout and footer style. Publish it in Appearance and every page follows it; your content, menu, logo and contact details stay. Its pages also arrive as drafts, to use their layouts. The template's scripts never run.")}</p>
        <label className={`btn-primary mt-4 inline-flex cursor-pointer ${!agree || !!reading ? "pointer-events-none opacity-50" : ""}`}>
          <Icon name="upload" size={16} />{reading || t("Upload template (.zip)")}
          <input type="file" accept=".zip" data-template-upload hidden disabled={!agree || !!reading} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void loadTemplate(f); }} />
        </label>
      </section>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card min-w-0 p-5">
          <h3 className="flex items-center gap-2 font-display font-bold text-brand"><Icon name="desktop" size={18} />{t("From your computer (free)")}</h3>
          <p className="mt-1 text-sm text-ink-soft">{t("The clone command opens each page in a browser on your computer, reads it and saves one ZIP. It costs nothing on Cloudflare and can sign in for you (you type the password in the site itself).")}</p>
          <pre className="mt-3 overflow-x-auto rounded-lg bg-brand-dark p-3 text-xs text-white" dir="ltr">{`cd apps/web
npm run clone -- https://old-site.com
npm run clone -- https://old-site.com --pages 60
npm run clone -- https://old-site.com --login`}</pre>
          <label className={`btn-primary mt-4 inline-flex cursor-pointer ${!agree ? "pointer-events-none opacity-50" : ""}`}>
            <Icon name="upload" size={16} />{t("Upload package (.zip)")}
            <input type="file" accept=".zip,application/zip" hidden disabled={!agree} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) { setTemplate(false); void loadPackage(f); } }} />
          </label>
        </section>
        <section className="card min-w-0 p-5">
          <h3 className="flex items-center gap-2 font-display font-bold text-brand"><Icon name="cloud" size={18} />{t("In the cloud (Browser Run)")}</h3>
          <p className="mt-1 text-sm text-ink-soft">{t("Uses Cloudflare Browser Run on your own account: about 12 seconds of browser time per page. The free plan includes 10 minutes a day. Public pages only (for sign-in, use the clone command).")}</p>
          {!cloud?.token ? <p className="mt-3 rounded-lg bg-sand p-3 text-sm">{t("Not set up yet: add your account ID and a Browser Run token in AI Studio › Settings.")}</p> : (
            <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_7rem]">
              <input className="field" dir="ltr" placeholder="https://old-site.com" value={cloudUrl} onChange={(e) => setCloudUrl(e.target.value)} aria-label={t("Site address")} />
              <label className="text-xs text-ink-soft">{t("Pages")}<input type="number" min={1} max={50} className="field" value={cloudPages} onChange={(e) => setCloudPages(Math.max(1, Math.min(50, Number(e.target.value) || 1)))} /></label>
            </div>
          )}
          <button type="button" className="btn-secondary mt-3" disabled={!agree || !cloud?.token || !cloudUrl || step === "capturing"} onClick={() => void captureInCloud()}>
            {step === "capturing" ? t("Capturing…") : `${t("Capture")} · ≈${Math.ceil((cloudPages * 12) / 60)} ${t("min of browser time")}`}
          </button>
        </section>
      </div>
      {step === "capturing" && <LogBox lines={lines} />}
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
    </div>
  );

  if (step === "review") return (
    <div className="space-y-4">
      <div className="card grid gap-4 p-5 md:grid-cols-4">
        <label className="text-sm"><span className="mb-1 block font-medium text-ink">{t("Language of the content")}</span>
          <select className="field" value={lang} onChange={(e) => setLang(e.target.value)}>{locales.map((l) => <option key={l} value={l}>{l.toUpperCase()}</option>)}</select>
        </label>
        <label className="text-sm md:col-span-2"><span className="mb-1 block font-medium text-ink">{t("How to rebuild")}</span>
          <select className="field" value={mode} onChange={(e) => setMode(e.target.value as CloneMode)}>
            <option value="smart">{t("Smart: EdgePress blocks where they fit, the rest exactly as it was")}</option>
            <option value="editable">{t("Editable: EdgePress blocks everywhere (closest match)")}</option>
            <option value="exact">{t("Exact: every section as it was (its own HTML and CSS)")}</option>
          </select>
        </label>
        <label className={`flex items-end gap-2 text-sm ${!aiReady ? "opacity-50" : ""}`} title={aiReady ? "" : t("Set up AI first (AI tab)")}>
          <input type="checkbox" disabled={!aiReady || mode === "exact"} checked={useAi} onChange={(e) => setUseAi(e.target.checked)} />
          <span>{t("Let the AI rebuild sections the rules cannot match (uses AI calls)")}</span>
        </label>
        <label className="flex items-center gap-2 text-sm md:col-span-4">
          <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
          <span>{t("When this site already has a page at the same address, put the clone into that page as its working copy (the live page stays until you publish). Otherwise the clone gets a new address.")}</span>
        </label>
      </div>
      {plan && (
        <>
          <div className="card p-5">
            <h3 className="font-display font-bold text-brand">{t("Design")}</h3>
            <div className="mt-3 flex flex-wrap items-center gap-4 text-sm">
              {(["brand", "accent", "bg", "ink", "heading"] as const).map((k) => (
                <span key={k} className="inline-flex items-center gap-2"><span className="h-6 w-6 rounded border border-line" style={{ background: plan.theme.colors[k] as string }} />{k}</span>
              ))}
              <span>{t("Corners")}: {plan.theme.radius}</span>
              <span>{t("Fonts")}: {plan.fonts.map((f) => f.family).join(", ") || plan.theme.fontPair}</span>
              <span>{t("Header")}: {plan.chrome.headerLayout} / {plan.chrome.headerMode}</span>
              <span>{t("Brand")}: {plan.brandName}</span>
            </div>
            <p className="mt-2 text-xs text-ink-soft">{t("Menu")}: {plan.nav.map((n) => Object.values(n.label).find(Boolean)).join(" · ") || t("none found")}</p>
          </div>
          <div className="card overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead className="bg-sand/60 text-start text-xs text-ink-soft"><tr><th className="p-3 text-start">{t("Page")}</th><th className="p-3 text-start">{t("New address")}</th><th className="p-3 text-start">{t("Sections")}</th><th className="p-3 text-start">{t("Text kept")}</th><th className="p-3 text-start">{t("Rebuild")}</th></tr></thead>
              <tbody>
                {pkg!.pages.map((p) => {
                  const pp = plan.pages.find((x) => x.n === p.n);
                  const k = kinds.find((x) => x.n === p.n);
                  const on = !include || include.includes(p.n);
                  return (
                    <tr key={p.n} className="border-t border-line align-top">
                      <td className="p-3"><label className="flex items-start gap-2"><input type="checkbox" checked={on} onChange={(e) => setInclude((cur) => { const all = cur ?? pkg!.pages.map((x) => x.n); return e.target.checked ? [...all, p.n] : all.filter((x) => x !== p.n); })} /><span><b className="block text-ink">{p.title || p.path}</b><span className="text-xs text-ink-soft" dir="ltr">{p.path}</span></span></label></td>
                      <td className="p-3 text-xs"><span dir="ltr">{pp ? (pp.home ? `/${lang} (home)` : `/${lang}/${pp.slug}`) : "—"}</span>{pp?.replaces && <span className="mt-0.5 block text-ink-soft">{t("working copy of the existing page")}</span>}</td>
                      <td className="p-3 text-xs">{pp ? <>{pp.sections.map((s) => s.kind).join(", ")}<br /><span className="text-ink-soft">{k?.native} {t("blocks")}, {k?.exact} {t("exact")}</span></> : "—"}</td>
                      <td className={`p-3 text-xs font-semibold ${(coverage[p.n] ?? 1) < 0.9 ? "text-amber-700" : "text-green-700"}`}>{pp ? `${Math.round((coverage[p.n] ?? 1) * 100)}%` : "—"}</td>
                      <td className="p-3"><select className="field py-1 text-xs" value={pageModes[p.n] ?? ""} onChange={(e) => setPageModes((m) => { const n = { ...m }; if (e.target.value) n[p.n] = e.target.value as CloneMode; else delete n[p.n]; return n; })}><option value="">{t("as chosen above")}</option><option value="smart">{t("smart")}</option><option value="editable">{t("editable")}</option><option value="exact">{t("exact")}</option></select></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {(plan.notes.length > 0 || pkg!.skipped.length > 0) && (
            <div className="card p-4 text-sm">
              <h3 className="font-semibold text-ink">{t("Notes")}</h3>
              <ul className="mt-1 list-disc space-y-0.5 ps-5 text-ink-soft">{plan.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn-primary" disabled={!plan.pages.length} onClick={() => void apply()}><Icon name="sparkle" size={16} />{t("Create drafts")} · {plan.pages.length} {t("page(s)")}</button>
            <button type="button" className="btn-secondary" onClick={downloadReport}><Icon name="download" size={16} />{t("Download the plan")}</button>
            <button type="button" className="text-sm text-ink-soft hover:text-ink" onClick={() => { setPkg(null); setPlan(null); setStep("source"); }}>{t("Start over")}</button>
          </div>
        </>
      )}
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
    </div>
  );

  if (step === "applying") return (
    <div className="card space-y-3 p-5">
      <h3 className="font-display font-bold text-brand">{t("Creating the drafts…")}</h3>
      {progress && <div><p className="text-sm text-ink">{progress.step}: {progress.done} / {progress.total}</p><div className="mt-1 h-2 overflow-hidden rounded bg-sand"><div className="h-full bg-accent transition-all" style={{ width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%` }} /></div></div>}
      <LogBox lines={lines} />
      <p className="text-xs text-ink-soft">{t("Keep this tab open until it finishes.")}</p>
    </div>
  );

  return (
    <div className="card space-y-4 p-5">
      <h3 className="flex items-center gap-2 font-display text-lg font-bold text-brand"><Icon name="ok" size={20} />{t("The clone is ready to review")}</h3>
      <ul className="space-y-1 text-sm">
        {result?.pages.map((p) => <li key={p.id}><a className="font-semibold text-accent-dark hover:underline" href={`/${locale}/admin/pages/${p.id}`}>{p.title}</a> <span className="text-ink-soft" dir="ltr">/{p.slug}</span>{p.home && <span className="ms-2 rounded bg-accent-soft px-1.5 py-0.5 text-xs">{p.staged ? t("home page working copy") : t("home page")}</span>}</li>)}
      </ul>
      <p className="text-sm text-ink-soft">{result?.forms.length ?? 0} {t("form(s)")}, {result?.redirects ?? 0} {t("redirect(s)")}{result?.errors ? `, ${result.errors} ${t("problem(s): see the job's log")}` : ""}.</p>
      <div className="flex flex-wrap gap-3">
        <a className="btn-primary" href={`/${locale}/admin?tab=appearance`}><Icon name="paint" size={16} />{t("Review the design")}</a>
        <button type="button" className="btn-secondary" onClick={downloadReport}><Icon name="download" size={16} />{t("Download the report")}</button>
        <button type="button" className="btn-secondary" onClick={() => onJob(jobId)}>{t("Open the job")}</button>
      </div>
    </div>
  );
}

function LogBox({ lines }: { lines: string[] }) {
  return <pre className="max-h-64 overflow-auto rounded-lg bg-brand-dark p-3 text-xs leading-relaxed text-white/85" dir="ltr" aria-live="polite">{lines.join("\n") || "…"}</pre>;
}
