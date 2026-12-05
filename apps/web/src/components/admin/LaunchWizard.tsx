"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { loadLibrary, ProgressSteps, runTemplateInstall, type InstallProgress, type TemplateInfo } from "./TemplateLibrary";

/* First-run steps 2 and 3: connect AI, then build the site, with an honest timeline (elapsed time, estimated
   phases, real import counts), and a finish screen that explains what to do next, how updates work and how to
   move to the real domain. */

type Provider = "workers-ai" | "anthropic" | "openai" | "google";
const PROVIDERS: { id: Provider; label: string; hint: string }[] = [
  { id: "workers-ai", label: "Free: Cloudflare Workers AI", hint: "No key, no cost on the free plan. Good for drafts and translation." },
  { id: "anthropic", label: "Anthropic (Claude)", hint: "Best writing quality. Key from console.anthropic.com." },
  { id: "openai", label: "OpenAI", hint: "Key from platform.openai.com." },
  { id: "google", label: "Google (Gemini)", hint: "Key from aistudio.google.com." },
];
// Estimated phases for "describe my business" (the server does them in one request; times are typical, not promised).
const BUILD_PHASES = [
  { at: 0, label: "Reading your description" },
  { at: 6, label: "Planning pages and navigation" },
  { at: 18, label: "Choosing colours, fonts and style" },
  { at: 28, label: "Writing page content" },
  { at: 75, label: "Saving everything as drafts" },
];

async function post(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { ok: res.ok, data: await res.json().catch(() => ({})) };
}

function Stepper({ step }: { step: 1 | 2 | 3 }) {
  const names = ["Secure the admin", "Connect AI", "Build the site"];
  return (
    <ol className="lw-stepper" aria-label="Setup progress">
      {names.map((n, i) => <li key={n} data-state={i + 1 < step ? "done" : i + 1 === step ? "now" : "next"}><span>{i + 1 < step ? "✓" : i + 1}</span>{n}</li>)}
    </ol>
  );
}

export default function LaunchWizard() {
  const router = useRouter();
  const [step, setStep] = useState<"ai" | "build" | "working" | "done">("ai");
  const [provider, setProvider] = useState<Provider>("workers-ai");
  const [key, setKey] = useState("");
  const [mode, setMode] = useState<"describe" | "import" | "starter">("starter");
  const [starter, setStarter] = useState("salon");
  const [templates, setTemplates] = useState<TemplateInfo[]>([]);
  const [canPhoto, setCanPhoto] = useState(false);
  const [photos, setPhotos] = useState(false);
  const [progress, setProgress] = useState<InstallProgress | null>(null);
  const [description, setDescription] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [imported, setImported] = useState<{ n: number; left: number | null }>({ n: 0, left: null });
  const [result, setResult] = useState<{ pages: number; name?: string; kind: "describe" | "import" | "starter"; left?: number | null; problems?: string[] } | null>(null);
  const started = useRef(0);

  // 4.0: the built-in template library (after AI is connected, so photos can be offered).
  useEffect(() => {
    if (step !== "build" || templates.length) return;
    loadLibrary().then((l) => { setTemplates(l.templates); setCanPhoto(l.ai.images); }, () => {});
  }, [step, templates.length]);

  useEffect(() => {
    if (step !== "working") return;
    const t = setInterval(() => setElapsed(Math.round((Date.now() - started.current) / 1000)), 1000);
    return () => clearInterval(t);
  }, [step]);

  async function connectAi() {
    setError(""); setBusy(true);
    const keys = provider === "workers-ai" ? {} : { [provider]: key.trim() };
    // Test the candidate first; only a working provider is saved.
    const test = await post("/api/admin/ai/test", { provider, key: provider === "workers-ai" ? undefined : key.trim() });
    if (!test.ok || test.data.ok === false) {
      setBusy(false);
      return setError(test.data.error || "The AI provider did not answer. Check the key, or choose the free option.");
    }
    const saved = await post("/api/admin/ai", { config: { enabled: true, defaultProvider: provider, keys } });
    setBusy(false);
    if (saved.ok) return setStep("build");
    setError(saved.data.error || "The AI settings could not be saved.");
  }

  async function build() {
    setError("");
    if (mode === "describe" && description.trim().length < 20) return setError("Write a sentence or two: what you offer, where, and the tone you like.");
    if (mode === "import" && !/^https?:\/\/\S+\.\S+/.test(url.trim())) return setError("Enter the full address, for example https://example.com");
    started.current = Date.now(); setElapsed(0); setImported({ n: 0, left: null }); setStep("working");
    try {
      if (mode === "starter") {
        const r = await runTemplateInstall({ id: starter, photos: canPhoto && photos }, setProgress);
        setResult({ kind: "starter", pages: r.pages, name: r.name, problems: r.problems });
      } else if (mode === "describe") {
        const r = await post("/api/admin/ai/build-site", { description });
        if (!r.ok) throw new Error(r.data.error || "The site could not be generated.");
        // First setup: the generated design is what the owner asked for, so it goes live now (pages stay drafts).
        await post("/api/admin/theme", { action: "publish" });
        setResult({ kind: "describe", pages: Array.isArray(r.data.pages) ? r.data.pages.length : 0, name: r.data.brandName });
      } else {
        let n = 0, finished = false, left: number | null = null;
        // The owner typed this address to import it: that is the approval for its host (3.8.4).
        const approveHosts: string[] = [];
        try { approveHosts.push(new URL(url.trim()).hostname.toLowerCase()); } catch { /* the server explains */ }
        for (let round = 0; round < 60; round++) {
          let r = await post("/api/admin/ai/import-site", { url: url.trim(), approveHosts });
          const other = typeof r.data.needsApproval === "string" ? r.data.needsApproval : "";
          if (!r.ok && other && !approveHosts.includes(other) && window.confirm(`${url.trim()} leads to ${other}. Read pages from ${other} for this import?`)) {
            approveHosts.push(other);
            r = await post("/api/admin/ai/import-site", { url: url.trim(), approveHosts });
          }
          if (!r.ok) throw new Error(r.data.error || "The site could not be imported.");
          n += Number(r.data.imported ?? 0);
          left = typeof r.data.remaining === "number" ? r.data.remaining : null;
          setImported({ n, left });
          if (r.data.done) { finished = true; break; }
        }
        setResult({ kind: "import", pages: n, left: finished ? 0 : left });
      }
      setStep("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
      setStep("build");
    }
  }

  const phase = [...BUILD_PHASES].reverse().find((p) => elapsed >= p.at) ?? BUILD_PHASES[0];
  return (
    <section className="lw ep3 az-signin">
      <div className="lw-card">
        {step !== "done" && <Stepper step={step === "ai" ? 2 : 3} />}

        {step === "ai" && (
          <>
            <h1>Connect AI</h1>
            <p className="lw-lede">AI designs your pages, writes and translates content, and answers visitors. You can switch provider any time in <b>AI</b> settings.</p>
            <div className="lw-options" role="radiogroup" aria-label="AI provider">
              {PROVIDERS.map((p) => (
                <label key={p.id} data-on={provider === p.id || undefined}>
                  <input type="radio" name="provider" checked={provider === p.id} onChange={() => setProvider(p.id)} />
                  <span><b>{p.label}</b><small>{p.hint}</small></span>
                </label>
              ))}
            </div>
            {provider !== "workers-ai" && <input type="password" autoComplete="off" className="field mt-3" placeholder="Paste your API key" value={key} onChange={(e) => setKey(e.target.value)} />}
            <p className="lw-note">Keys are stored encrypted on your site and are never shown again in the browser.</p>
            <div className="lw-actions">
              <button type="button" className="btn-secondary" disabled={busy} onClick={() => setStep("build")}>Skip for now</button>
              <button type="button" className="btn-primary" disabled={busy || (provider !== "workers-ai" && key.trim().length < 10)} onClick={connectAi}>{busy ? "Testing the connection…" : "Connect and continue"}</button>
            </div>
          </>
        )}

        {step === "build" && (
          <>
            <h1>Build your site</h1>
            <p className="lw-lede">Pick a starting point. Everything is created as <b>drafts</b>: nothing is public until you publish it.</p>
            <div className="lw-modes lw-modes-3">
              <button type="button" data-on={mode === "starter" || undefined} onClick={() => setMode("starter")}><b>Start from a template</b><small>Eight complete sites for your kind of business. Ready in under a minute.</small></button>
              <button type="button" data-on={mode === "describe" || undefined} onClick={() => setMode("describe")}><b>Describe my business</b><small>AI drafts the theme, menu and pages. About 1 to 2 minutes.</small></button>
              <button type="button" data-on={mode === "import" || undefined} onClick={() => setMode("import")}><b>Import my current website</b><small>Copies your pages and text. A few seconds per page.</small></button>
            </div>
            {mode === "starter" ? (
              <>
                <div className="lw-templates" role="radiogroup" aria-label="Template">
                  {templates.map((tpl) => (
                    <label key={tpl.id} data-on={starter === tpl.id || undefined}>
                      <input type="radio" name="starter" checked={starter === tpl.id} onChange={() => setStarter(tpl.id)} />
                      {/* eslint-disable-next-line @next/next/no-img-element -- a static screenshot */}
                      <img src={tpl.preview} alt="" width={320} height={200} loading="lazy" />
                      <b data-no-translate>{tpl.name}</b><small>{tpl.category}</small>
                    </label>
                  ))}
                </div>
                <p className="lw-note">Preview every page of a template at full size later in <i>Appearance › Site templates</i>.</p>
                {canPhoto && <label className="lw-check"><input type="checkbox" checked={photos} onChange={(e) => setPhotos(e.target.checked)} /> Make photos for the pictures with Workers AI (about a minute more)</label>}
              </>
            ) : mode === "describe" ? (
              <textarea className="field mt-3 min-h-32" maxLength={2000} placeholder="e.g. Nail studio in Toronto: gel and acrylic sets, nail art, pedicures. Online booking. Calm, elegant, welcoming." value={description} onChange={(e) => setDescription(e.target.value)} />
            ) : (
              <input className="field mt-3" inputMode="url" placeholder="https://your-current-site.com" value={url} onChange={(e) => setUrl(e.target.value)} />
            )}
            <div className="lw-actions">
              <button type="button" className="btn-secondary" onClick={() => router.refresh()}>Skip: I will build it myself</button>
              <button type="button" className="btn-primary" onClick={build}>Build my site</button>
            </div>
          </>
        )}

        {step === "working" && (
          <>
            <h1>{mode === "describe" ? "Designing your site" : mode === "starter" ? "Applying your design" : "Importing your website"}</h1>
            <p className="lw-lede">Keep this tab open. <span className="lw-mono">{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}</span> elapsed{mode === "describe" ? ", usually 1 to 2 minutes" : ""}.</p>
            {mode === "starter" && progress ? (
              <ProgressSteps progress={progress} texts={false} photos={canPhoto && photos} />
            ) : mode === "describe" ? (
              <ol className="lw-timeline">
                {BUILD_PHASES.map((p) => <li key={p.label} data-state={p === phase ? "now" : elapsed >= p.at ? "done" : "next"}>{p.label}</li>)}
              </ol>
            ) : (
              <div className="lw-import"><b>{imported.n}</b> page{imported.n === 1 ? "" : "s"} imported{imported.left !== null ? `, ${imported.left} to go` : ""}</div>
            )}
            <div className="lw-demo">
              <p className="lw-eyebrow">While you wait: what EdgePress does for you</p>
              <ul>
                <li><b>Pages and blog</b> with a drag-and-drop editor, revisions and scheduled publishing.</li>
                <li><b>Leads and bookings</b>: forms and appointments arrive in one inbox, with AI-drafted replies.</li>
                <li><b>SEO and speed</b>: sitemaps, structured data and audits, served from Cloudflare worldwide.</li>
                <li><b>Daily backups</b> to your own storage, kept for 7 days.</li>
              </ul>
            </div>
          </>
        )}

        {step === "done" && result && (
          <>
            <p className="lw-eyebrow">Setup complete</p>
            <h1>{result.kind === "starter" ? `${result.name || "Your template"} is ready: ${result.pages} draft pages` : result.pages ? `${result.pages} draft page${result.pages === 1 ? "" : "s"} ready${result.name ? ` for ${result.name}` : ""}` : "Your admin is ready"}</h1>
            {result.kind === "starter" && (
              <div className="lw-publish">
                <p>Nothing is public yet. Look at the drafts in <i>Pages</i>, or publish the whole site now: the new design, menu and pages go live, and each page it replaces keeps its previous version.</p>
                {!!result.problems?.length && <p className="lw-error" role="status">Some photos were skipped: {result.problems.slice(0, 2).join(" · ")}</p>}
                <div className="lw-actions">
                  <button type="button" className="btn-secondary" disabled={busy} onClick={() => router.refresh()}>Keep as drafts</button>
                  <button type="button" className="btn-primary" disabled={busy} onClick={async () => { setBusy(true); const r = await post("/api/admin/site-templates", { action: "publish" }); setBusy(false); if (r.ok) router.refresh(); else setError(r.data.error || "Could not publish the design."); }}>Publish the site</button>
                </div>
              </div>
            )}
            {result.kind === "import" && result.left !== 0 && (
              <p className="lw-error" role="status">The import stopped before the end{result.left ? ` (${result.left} pages left)` : ""}. Run <i>Import</i> again in <i>Pages</i> with the same address: it continues where it stopped.</p>
            )}
            <p className="lw-lede">Here is what to do next. A checklist and an optional 1-minute tour are waiting on the dashboard.</p>
            <ol className="lw-next">
              <li><b>Make it yours</b><span>Open <i>Pages</i> to replace the sample text and images (drafts need publishing). Adjust colours and logo in <i>Appearance</i>.</span></li>
              <li><b>Turn on two-factor sign-in</b><span>In <i>Security</i>. Save the recovery codes it shows.</span></li>
              <li><b>Connect your domain when ready</b><span>In <i>Cloudflare › Domain</i>, with a token that expires within 24 hours. Test on a sub-address (e.g. <code>new.yourdomain.com</code>) first. Email records are never touched, and one click restores the old ones.</span></li>
              <li><b>Updates</b><span>Installed with the Deploy button: updates are automatic, with a health check and rollback. See <i>Updates</i> to update now or turn them off.</span></li>
            </ol>
            <div className="lw-actions"><button type="button" className="btn-primary" onClick={() => router.refresh()}>Open the dashboard</button></div>
          </>
        )}

        {error && <p className="lw-error" role="alert">{error}</p>}
      </div>
    </section>
  );
}
