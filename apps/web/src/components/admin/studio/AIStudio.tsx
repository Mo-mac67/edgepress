"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../AdminIcon";
import { useAdminUI } from "../ui";
import { CloneWizard } from "./CloneWizard";
import type { Locale } from "@/i18n/config";
import type { Block, Page, ThemeSettings } from "@/lib/cms-types";
import type { StudioJob, StudioLog } from "@/lib/clone-store";

const t = (s: string) => s; // admin catalog marker
type View = "clone" | "jobs" | "assistant" | "settings";

const post = async <T,>(url: string, body: unknown): Promise<T> => {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
  return d as T;
};
const save = (name: string, text: string, type: string) => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
};

/**
 * AI Studio (3.8): long AI work in one place. Clone a site, follow each job (log, what it created, downloads),
 * talk with the assistant about the result and let it propose changes (applied to drafts only, with undo), and
 * the settings and usage that go with it.
 */
export function AIStudio({ locale }: { locale: Locale }) {
  const [view, setView] = useState<View>("clone");
  const [jobId, setJobId] = useState("");
  const [locales, setLocales] = useState<string[]>([locale]);
  const [aiReady, setAiReady] = useState(false);
  useEffect(() => {
    fetch("/api/admin/settings").then((r) => r.json()).then((d) => setLocales(d.settings?.locales?.length ? d.settings.locales : ["en", "fr"])).catch(() => {});
    fetch("/api/admin/ai").then((r) => r.json()).then((d) => setAiReady(!!d.ready && d.config?.enabled !== false)).catch(() => {});
  }, []);
  const tabs: { id: View; label: string; icon: "copy" | "history" | "sparkle" | "settings" }[] = [
    { id: "clone", label: t("Clone a site"), icon: "copy" },
    { id: "jobs", label: t("Jobs and logs"), icon: "history" },
    { id: "assistant", label: t("Assistant"), icon: "sparkle" },
    { id: "settings", label: t("Settings and usage"), icon: "settings" },
  ];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2" role="tablist">
        {tabs.map((x) => (
          <button key={x.id} type="button" role="tab" aria-selected={view === x.id} onClick={() => setView(x.id)}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold ${view === x.id ? "bg-brand text-white" : "bg-surface-soft text-ink-soft hover:text-ink"}`}>
            <Icon name={x.icon} size={16} />{x.label}
          </button>
        ))}
      </div>
      {view === "clone" && <CloneWizard locale={locale} locales={locales} aiReady={aiReady} onJob={(id) => { setJobId(id); }} />}
      {view === "jobs" && <Jobs locale={locale} selected={jobId} onSelect={setJobId} onAsk={() => setView("assistant")} />}
      {view === "assistant" && <Assistant locale={locale} jobId={jobId} onJob={setJobId} aiReady={aiReady} />}
      {view === "settings" && <Settings />}
    </div>
  );
}

// ─── Jobs ────────────────────────────────────────────────────
function Jobs({ locale, selected, onSelect, onAsk }: { locale: Locale; selected: string; onSelect: (id: string) => void; onAsk: () => void }) {
  const ui = useAdminUI();
  const [jobs, setJobs] = useState<StudioJob[] | null>(null);
  const [detail, setDetail] = useState<{ job: StudioJob; logs: StudioLog[] } | null>(null);
  const [level, setLevel] = useState<"all" | "warn" | "error">("all");
  const load = useCallback(() => fetch("/api/admin/studio/jobs").then((r) => r.json()).then((d) => setJobs(d.jobs ?? [])).catch(() => setJobs([])), []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!selected) return;
    fetch(`/api/admin/studio/jobs?id=${encodeURIComponent(selected)}`).then((r) => r.json()).then((d) => setDetail(d.job ? d : null)).catch(() => {});
  }, [selected]);
  const shown = selected && detail?.job.id === selected ? detail : null;
  if (!jobs) return <p className="text-sm text-ink-soft">{t("Loading…")}</p>;
  if (!jobs.length) return <div className="card p-8 text-center text-sm text-ink-soft">{t("No jobs yet. A clone appears here with its log, what it created and its downloads.")}</div>;
  const logs = shown?.logs.filter((l) => level === "all" || l.level === level || (level === "warn" && l.level === "error")) ?? [];
  return (
    <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
      <ul className="card divide-y divide-line p-0">
        {jobs.map((j) => (
          <li key={j.id}>
            <button type="button" onClick={() => onSelect(j.id)} className={`block w-full p-3 text-start text-sm ${selected === j.id ? "bg-accent-soft/50" : "hover:bg-sand/50"}`}>
              <b className="block text-ink">{j.title}</b>
              <span className="text-xs text-ink-soft">{new Date(j.createdAt).toLocaleString()} · <Status s={j.status} /> · {j.results?.pages?.length ?? 0} {t("page(s)")}</span>
            </button>
          </li>
        ))}
      </ul>
      {shown ? (
        <div className="space-y-4">
          <div className="card p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div><h3 className="font-display text-lg font-bold text-brand">{shown.job.title}</h3><p className="text-xs text-ink-soft" dir="ltr">{shown.job.source}</p></div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn-secondary py-1.5 text-sm" onClick={onAsk}><Icon name="sparkle" size={15} />{t("Ask the assistant")}</button>
                <button type="button" className="btn-secondary py-1.5 text-sm" onClick={() => save(`job-${shown.job.id}.json`, JSON.stringify(shown, null, 2), "application/json")}><Icon name="download" size={15} />{t("Job (JSON)")}</button>
                <button type="button" className="btn-secondary py-1.5 text-sm" onClick={() => save(`job-${shown.job.id}-log.csv`, ["time,level,message,details", ...shown.logs.map((l) => [l.at, l.level, l.message, l.data === undefined ? "" : JSON.stringify(l.data)].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))].join("\r\n"), "text/csv")}><Icon name="download" size={15} />{t("Log (CSV)")}</button>
                <button type="button" className="ed-icon ed-danger" aria-label={t("Delete job record")} title={t("Delete the job record (the pages stay)")} onClick={async () => { if (await ui.confirm({ title: t("Delete this job record?"), message: t("Only the record and its log are deleted. The pages, forms and design it created stay."), confirmLabel: t("Delete record") })) { await post("/api/admin/studio/jobs", { action: "delete", id: shown.job.id }); onSelect(""); void load(); } }}><Icon name="trash" size={15} /></button>
              </div>
            </div>
            <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-4">
              <div><dt className="text-xs text-ink-soft">{t("Status")}</dt><dd><Status s={shown.job.status} /></dd></div>
              <div><dt className="text-xs text-ink-soft">{t("Forms / redirects")}</dt><dd>{shown.job.results?.forms?.length ?? 0} / {shown.job.results?.redirects ?? 0}</dd></div>
              <div><dt className="text-xs text-ink-soft">{t("Files to Media")}</dt><dd>{shown.job.results?.media ?? 0}</dd></div>
              <div><dt className="text-xs text-ink-soft">{t("AI calls / browser time")}</dt><dd>{shown.job.usage?.aiCalls ?? 0} / {shown.job.usage?.browserSeconds ?? 0} s</dd></div>
            </dl>
            {!!shown.job.results?.pages?.length && (
              <table className="mt-4 w-full text-sm">
                <thead className="text-xs text-ink-soft"><tr><th className="py-1 text-start">{t("Page")}</th><th className="py-1 text-start">{t("Address")}</th><th className="py-1 text-start">{t("Blocks / exact")}</th><th className="py-1 text-start">{t("Text kept")}</th></tr></thead>
                <tbody>{shown.job.results.pages.map((p) => (
                  <tr key={p.n} className="border-t border-line"><td className="py-1.5"><a className="font-semibold text-accent-dark hover:underline" href={`/${locale}/admin/pages/${p.id}`}>{p.title}</a>{p.home && <span className="ms-2 text-xs text-ink-soft">({t("home")})</span>}</td><td className="py-1.5 text-xs" dir="ltr">/{p.slug}</td><td className="py-1.5 text-xs">{p.native ?? "—"} / {p.exact ?? "—"}</td><td className="py-1.5 text-xs">{p.coverage === undefined ? "—" : `${Math.round(p.coverage * 100)}%`}</td></tr>
                ))}</tbody>
              </table>
            )}
            {!!shown.job.notes?.length && <ul className="mt-4 list-disc space-y-0.5 ps-5 text-xs text-ink-soft">{shown.job.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
          </div>
          <div className="card p-0">
            <div className="flex items-center justify-between border-b border-line p-3">
              <h4 className="text-sm font-semibold text-ink">{t("Log")}</h4>
              <select className="field w-auto py-1 text-xs" value={level} onChange={(e) => setLevel(e.target.value as typeof level)} aria-label={t("Show")}><option value="all">{t("Everything")}</option><option value="warn">{t("Warnings and errors")}</option><option value="error">{t("Errors")}</option></select>
            </div>
            <ol className="max-h-[28rem] divide-y divide-line overflow-auto text-xs">
              {logs.map((l) => (
                <li key={l.id} className="flex gap-3 p-2.5">
                  <span className="shrink-0 text-ink-soft" dir="ltr">{new Date(l.at).toLocaleTimeString()}</span>
                  <span className={`shrink-0 font-semibold ${l.level === "error" ? "text-red-600" : l.level === "warn" ? "text-amber-700" : "text-ink-soft"}`}>{l.level}</span>
                  <span className="min-w-0 flex-1 text-ink">{l.message}{l.data !== undefined && <details className="mt-1"><summary className="cursor-pointer text-ink-soft">{t("details")}</summary><pre className="mt-1 overflow-x-auto whitespace-pre-wrap text-[11px] text-ink-soft" dir="ltr">{JSON.stringify(l.data, null, 2)}</pre></details>}</span>
                </li>
              ))}
              {!logs.length && <li className="p-4 text-center text-ink-soft">{t("Nothing logged")}</li>}
            </ol>
          </div>
        </div>
      ) : <div className="card p-8 text-center text-sm text-ink-soft">{t("Choose a job to see its log and results.")}</div>}
    </div>
  );
}
function Status({ s }: { s: StudioJob["status"] }) {
  const c = s === "done" ? "text-green-700" : s === "failed" ? "text-red-600" : "text-amber-700";
  return <span className={`font-semibold ${c}`}>{s}</span>;
}

// ─── Assistant ───────────────────────────────────────────────
type Action = { type: "restyle" | "edit_text" | "convert_section" | "remove_block" | "undo"; [k: string]: unknown };
type Msg = { role: "user" | "assistant"; content: string; actions?: Action[] };
type Undo = { label: string; pageId?: string; blocks?: Block[]; theme?: ThemeSettings };

function Assistant({ locale, jobId, onJob, aiReady }: { locale: Locale; jobId: string; onJob: (id: string) => void; aiReady: boolean }) {
  const ui = useAdminUI();
  const [jobs, setJobs] = useState<StudioJob[]>([]);
  const [pageId, setPageId] = useState("");
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const undo = useRef<Undo[]>([]);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { fetch("/api/admin/studio/jobs").then((r) => r.json()).then((d) => setJobs(d.jobs ?? [])).catch(() => {}); }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [msgs]);
  const job = jobs.find((j) => j.id === jobId);
  const log = (message: string, level: "info" | "warn" = "info") => jobId ? post("/api/admin/studio/jobs", { action: "log", id: jobId, entries: [{ level, message: `Assistant: ${message}` }] }).catch(() => {}) : Promise.resolve();

  async function send() {
    const message = text.trim();
    if (!message || busy) return;
    setText("");
    setMsgs((m) => [...m, { role: "user", content: message }]);
    setBusy(true);
    try {
      const d = await post<{ reply: string; actions: Action[] }>("/api/admin/studio/assistant", { message, history: msgs.slice(-8).map(({ role, content }) => ({ role, content })), jobId: jobId || undefined, pageId: pageId || undefined, locale });
      setMsgs((m) => [...m, { role: "assistant", content: d.reply, actions: d.actions }]);
    } catch (e) { setMsgs((m) => [...m, { role: "assistant", content: (e as Error).message }]); }
    finally { setBusy(false); }
  }

  async function loadPage(id: string): Promise<{ page: Page; blocks: Block[] }> {
    const d = await (await fetch("/api/admin/pages")).json();
    const page = (d.pages as Page[]).find((p) => p.id === id);
    if (!page) throw new Error(t("Page not found"));
    return { page, blocks: page.staged?.blocks ?? page.blocks };
  }
  async function savePage(page: Page, blocks: Block[]) {
    const res = await fetch(`/api/admin/pages/${page.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ intent: "draft", base: page.rev ?? 0, blocks }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(res.status === 409 ? t("Someone changed this page meanwhile: ask again") : d.error || t("Could not save"));
  }

  async function run(a: Action) {
    try {
      if (a.type === "undo") {
        const last = undo.current.pop();
        if (!last) { ui.toast(t("Nothing to undo in this session"), "error"); return; }
        if (last.theme) await post("/api/admin/theme", { action: "draft", theme: last.theme });
        if (last.pageId && last.blocks) { const { page } = await loadPage(last.pageId); await savePage(page, last.blocks); }
        await log(`undid "${last.label}"`);
        ui.toast(t("Undone"), "success");
        return;
      }
      if (a.type === "restyle") {
        const d = await (await fetch("/api/admin/theme")).json();
        const current: ThemeSettings = d.draft?.theme ?? d.theme;
        const colors = Object.fromEntries(Object.entries((a.colors as Record<string, string>) ?? {}).filter(([k, v]) => ["brand", "accent", "bg", "ink", "heading"].includes(k) && /^#[0-9a-f]{6}$/i.test(v)));
        const next: ThemeSettings = { ...current, colors: { ...current.colors, ...colors }, ...(["sharp", "soft", "round"].includes(String(a.radius)) ? { radius: a.radius as ThemeSettings["radius"] } : {}), ...(["modern", "elegant", "bold", "minimal", "editorial"].includes(String(a.fontPair)) ? { fontPair: a.fontPair as ThemeSettings["fontPair"] } : {}) };
        undo.current.push({ label: "restyle", theme: current });
        await post("/api/admin/theme", { action: "draft", theme: next });
        await log(`changed the design draft (${Object.keys(colors).join(", ") || "type and corners"})`);
        ui.toast(t("Design draft updated: review it in Appearance"), "success");
        return;
      }
      const { page, blocks } = await loadPage(String(a.pageId));
      const i = blocks.findIndex((b) => b.id === a.blockId);
      if (i < 0) throw new Error(t("Block not found"));
      let next = blocks.slice();
      if (a.type === "remove_block") next.splice(i, 1);
      if (a.type === "convert_section") {
        if (blocks[i].type !== "section") throw new Error(t("Only exact sections can be converted"));
        const { richFromSection } = await import("@/lib/clone/html");
        next[i] = { id: blocks[i].id, type: "richtext", data: { html: { en: "", fr: "", [locale]: richFromSection(String(blocks[i].data.html ?? "")) } } };
      }
      if (a.type === "edit_text") {
        const path = String(a.field ?? "").split(".");
        const data = structuredClone(blocks[i].data) as Record<string, unknown>;
        let target: Record<string, unknown> = data;
        for (const k of path.slice(0, -1)) { const v = target[k]; if (!v || typeof v !== "object") throw new Error(t("Field not found")); target = v as Record<string, unknown>; }
        const key = path[path.length - 1];
        const cur = target[key];
        target[key] = cur && typeof cur === "object" ? { ...(cur as Record<string, string>), [locale]: String(a.value ?? "") } : String(a.value ?? "");
        next = blocks.map((b, k) => (k === i ? { ...b, data } : b));
      }
      undo.current.push({ label: a.type, pageId: page.id, blocks });
      await savePage(page, next);
      await log(`${a.type} on page ${page.slug || "home"}, block ${a.blockId}`);
      ui.toast(t("Saved to the page's working copy"), "success");
    } catch (e) { ui.toast((e as Error).message, "error"); }
  }

  const label = (a: Action) => a.type === "restyle" ? t("Change the design draft") : a.type === "undo" ? t("Undo the last change") : a.type === "edit_text" ? `${t("Change text")}: “${String(a.value ?? "").slice(0, 60)}”` : a.type === "convert_section" ? t("Make this section editable text") : t("Remove this block");
  if (!aiReady) return <div className="card p-6 text-sm text-ink-soft">{t("Set up AI first (AI tab): the assistant needs a model to talk to.")}</div>;
  return (
    <div className="card flex h-[36rem] flex-col p-0">
      <div className="flex flex-wrap items-center gap-2 border-b border-line p-3 text-sm">
        <label className="flex items-center gap-2">{t("Job")}<select className="field w-auto py-1" value={jobId} onChange={(e) => { onJob(e.target.value); setPageId(""); }}><option value="">{t("none")}</option>{jobs.map((j) => <option key={j.id} value={j.id}>{j.title}</option>)}</select></label>
        {job?.results?.pages?.length ? <label className="flex items-center gap-2">{t("Page")}<select className="field w-auto py-1" value={pageId} onChange={(e) => setPageId(e.target.value)}><option value="">{t("none")}</option>{job.results.pages.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select></label> : null}
        <span className="ms-auto text-xs text-ink-soft">{t("Changes go to drafts and working copies only, with undo.")}</span>
      </div>
      <div className="flex-1 space-y-3 overflow-auto p-4">
        {!msgs.length && <p className="text-sm text-ink-soft">{t("Ask about the clone (“which sections were kept exact, and why?”) or for a change (“make the accent colour darker”, “turn the third section into editable text”).")}</p>}
        {msgs.map((m, i) => (
          <div key={i} className={m.role === "user" ? "ms-auto max-w-[80%] rounded-xl bg-brand p-3 text-sm text-white" : "max-w-[85%] rounded-xl bg-sand p-3 text-sm text-ink"}>
            <p className="whitespace-pre-wrap">{m.content}</p>
            {!!m.actions?.length && <div className="mt-2 flex flex-wrap gap-2">{m.actions.map((a, k) => <button key={k} type="button" className="btn-secondary ep-btn-s bg-surface" onClick={() => void run(a)}>{label(a)}</button>)}</div>}
          </div>
        ))}
        {busy && <p className="text-sm text-ink-soft">…</p>}
        <div ref={end} />
      </div>
      <form className="flex gap-2 border-t border-line p-3" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <input className="field flex-1" value={text} onChange={(e) => setText(e.target.value)} placeholder={t("Write to the assistant…")} aria-label={t("Message")} />
        <button type="submit" className="btn-primary" disabled={busy || !text.trim()}>{t("Send")}</button>
      </form>
    </div>
  );
}

// ─── Settings and usage ──────────────────────────────────────
function Settings() {
  const ui = useAdminUI();
  const [accountId, setAccountId] = useState("");
  const [token, setToken] = useState("");
  const [usage, setUsage] = useState<{ feature: string; provider: string; calls: number; inTokens: number; outTokens: number }[]>([]);
  const [budget, setBudget] = useState(0);
  useEffect(() => {
    fetch("/api/admin/studio/settings").then((r) => r.json()).then((d) => { setAccountId(d.browserRun?.accountId ?? ""); setToken(d.browserRun?.token ?? ""); }).catch(() => {});
    fetch("/api/admin/ai").then((r) => r.json()).then((d) => { setUsage(d.usage ?? []); setBudget(d.config?.callBudget ?? 0); }).catch(() => {});
  }, []);
  const calls = usage.reduce((a, u) => a + u.calls, 0);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="card space-y-3 p-5">
        <h3 className="font-display font-bold text-brand">{t("Cloud capture (Cloudflare Browser Run)")}</h3>
        <p className="text-sm text-ink-soft">{t("Optional. Lets the Studio open pages in a browser on your Cloudflare account instead of running the clone command. Create a token in Cloudflare › My Profile › API Tokens › Create custom token, with only the permission Account › Browser Run › Edit (called Browser Rendering in older dashboards). You can give it an end date. The token stays on your site and is never shown again.")}</p>
        <label className="block text-sm"><span className="mb-1 block font-medium text-ink">{t("Account ID")}</span><input className="field" dir="ltr" value={accountId} onChange={(e) => setAccountId(e.target.value.trim())} placeholder="0123456789abcdef0123456789abcdef" /></label>
        <label className="block text-sm"><span className="mb-1 block font-medium text-ink">{t("API token")}</span><input className="field" dir="ltr" type="password" autoComplete="off" value={token === "set" ? "" : token} placeholder={token === "set" ? t("saved (type a new one to replace it)") : ""} onChange={(e) => setToken(e.target.value.trim())} /></label>
        <div className="flex gap-2">
          <button type="button" className="btn-primary" onClick={async () => { try { await post("/api/admin/studio/settings", { accountId, token: token || "set" }); ui.toast(t("Saved"), "success"); } catch (e) { ui.toast((e as Error).message, "error"); } }}>{t("Save")}</button>
          <button type="button" className="btn-secondary" onClick={async () => { await post("/api/admin/studio/settings", { accountId: "", token: "" }); setAccountId(""); setToken(""); ui.toast(t("Removed"), "success"); }}>{t("Remove")}</button>
        </div>
        <p className="text-xs text-ink-soft">{t("Cost: the free plan includes 10 minutes of browser time a day; the paid plan includes 10 hours a month, then about $0.09 an hour. The Studio shows an estimate before each capture. The clone command on your own computer is always free.")}</p>
      </section>
      <section className="card space-y-3 p-5">
        <h3 className="font-display font-bold text-brand">{t("AI usage")}</h3>
        <p className="text-sm text-ink-soft">{calls} {t("call(s) so far")}{budget ? ` · ${t("limit")} ${budget}` : ` · ${t("no limit set (AI tab › call budget)")}`}</p>
        <table className="w-full text-sm">
          <thead className="text-xs text-ink-soft"><tr><th className="py-1 text-start">{t("Feature")}</th><th className="py-1 text-start">{t("Provider")}</th><th className="py-1 text-end">{t("Calls")}</th><th className="py-1 text-end">{t("Tokens in / out")}</th></tr></thead>
          <tbody>{usage.map((u, i) => <tr key={i} className="border-t border-line"><td className="py-1">{u.feature}</td><td className="py-1">{u.provider}</td><td className="py-1 text-end">{u.calls}</td><td className="py-1 text-end" dir="ltr">{u.inTokens.toLocaleString()} / {u.outTokens.toLocaleString()}</td></tr>)}</tbody>
        </table>
        {!usage.length && <p className="text-xs text-ink-soft">{t("No AI calls yet.")}</p>}
      </section>
    </div>
  );
}
