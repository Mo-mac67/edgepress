"use client";
import LaunchWizard from "./LaunchWizard";
import PasswordMeter from "./PasswordMeter";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { BrandMark } from "@/components/BrandMark";

export function AdminLogin() {
  const [mode, setMode] = useState<"loading" | "setup" | "login">("loading");
  // Auth is a focused task — hide the public site chrome (same pattern as the
  // editors) so the wizard/login isn't sandwiched between marketing header
  // and footer.
  const hideChrome = <style dangerouslySetInnerHTML={{ __html: "body>header,body>footer{display:none!important} main{margin:0!important}" }} />;

  useEffect(() => {
    fetch("/api/setup")
      .then((r) => r.json())
      .then((d) => setMode(d.done ? "login" : "setup"))
      .catch(() => setMode("login"));
  }, []);

  if (mode === "loading") {
    return <section className="admin-ui container-page flex min-h-[70vh] items-center justify-center">{hideChrome}<p className="text-sm text-ink-soft">Loading…</p></section>;
  }
  return (
    <div className="admin-ui ep3 az-signin">
      {hideChrome}
      {mode === "setup" ? <SetupWizard /> : <LoginForm />}
    </div>
  );
}

function LoginForm() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [needsCode, setNeedsCode] = useState(false);
  const [error, setError] = useState(() => {
    if (typeof window === "undefined") return "";
    const reason = new URLSearchParams(window.location.search).get("sso");
    if (!reason || reason === "off") return "";
    return reason === "email" ? "That Google account isn't on the allowlist." : "Google sign-in failed — try again or use your password.";
  });
  const [loading, setLoading] = useState(false);
  const [sso, setSso] = useState(false);

  useEffect(() => {
    fetch("/api/auth/oauth/google").then(async (r) => r.ok && setSso((await r.json()).enabled === true)).catch(() => {});
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    const res = await fetch("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: username || undefined, password, code: code || undefined }),
    });
    const data = await res.json().catch(() => ({}));
    setLoading(false);
    if (res.ok && data.ok) return router.refresh();
    if (data.needsCode) {
      setNeedsCode(true);
      setError(res.status === 401 ? "Invalid authentication code." : "");
      return;
    }
    if (res.status === 429) return setError("Too many attempts. Wait a minute, then try again.");
    if (data.reason) return setError(String(data.error));
    setError("Incorrect password.");
  }

  return (
    <section className="container-page flex min-h-[70vh] items-center justify-center py-16">
      <form onSubmit={submit} className="card w-full max-w-sm p-7">
        <BrandMark size={44} />
        <h1 className="mt-4 font-display text-xl font-bold text-brand">EdgePress Admin</h1>
        <p className="mt-1 text-sm text-ink-soft">Sign in to manage your site.</p>
        <label className="mt-5 block">
          <span className="mb-1.5 block text-sm font-medium text-ink-soft">Username <span className="font-normal text-ink-soft/70">(optional for owner)</span></span>
          <input type="text" autoComplete="username" className="field" value={username} placeholder="owner or team name" onChange={(e) => setUsername(e.target.value)} disabled={needsCode} />
        </label>
        <label className="mt-3 block">
          <span className="mb-1.5 block text-sm font-medium text-ink-soft">Password</span>
          <input type="password" autoComplete="current-password" className="field" value={password} placeholder="••••••••" onChange={(e) => setPassword(e.target.value)} autoFocus disabled={needsCode} />
        </label>
        {needsCode && (
          <label className="mt-3 block">
            <span className="mb-1.5 block text-sm font-medium text-ink-soft">Authentication code</span>
            <input autoComplete="one-time-code" className="field tracking-[0.2em]" value={code} placeholder="000000 or xxxx-xxxx" maxLength={9} onChange={(e) => setCode(e.target.value.replace(/[^0-9a-zA-Z-]/g, ""))} autoFocus />
            <span className="mt-1 block text-xs text-ink-soft">From your authenticator app, or a single-use recovery code.</span>
          </label>
        )}
        {error && <p className="mt-3 text-sm font-medium text-red-600">{error}</p>}
        <button type="submit" disabled={loading} className="btn-primary mt-5 w-full">
          {loading ? "Signing in…" : needsCode ? "Verify" : "Sign in"}
        </button>
        <p className="mt-3 text-xs text-ink-soft">Forgot the owner password? Run the EdgePress toolkit and choose <b>Reset an owner password</b> (it needs the site&apos;s Cloudflare account).</p>
        {sso && (
          // OAuth needs a full-page navigation to the API route — <Link> would be wrong here.
          // eslint-disable-next-line @next/next/no-html-link-for-pages
          <a href="/api/auth/oauth/google/start" className="btn-secondary mt-3 flex w-full items-center justify-center gap-2">
            <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden><path fill="currentColor" d="M21.35 11.1H12v2.9h5.3c-.5 2.5-2.6 3.9-5.3 3.9a6 6 0 1 1 0-12c1.5 0 2.9.5 4 1.5l2.2-2.2A9 9 0 1 0 12 21c5.2 0 8.9-3.6 8.9-8.9 0-.3 0-.7-.1-1z"/></svg>
            Sign in with Google
          </a>
        )}
      </form>
    </section>
  );
}

/** First-run wizard: name the site + set the admin password. Shown until the
 *  owner completes setup (no more admin/admin default). */
function SetupWizard() {
  // The installer prints .../admin#token=<SETUP_TOKEN>; the fragment never reaches the server or its logs.
  const [setupToken, setSetupToken] = useState(() => (typeof window === "undefined" ? "" : /(?:^|[#&])token=([^&]+)/.exec(window.location.hash)?.[1] ?? ""));
  const [launched, setLaunched] = useState(false);
  const [siteName, setSiteName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (password.length < 12) return setError("Password must be at least 12 characters.");
    if (password !== confirm) return setError("Passwords don't match.");
    setLoading(true);
    const res = await fetch("/api/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ siteName, password, setupToken }),
    });
    setLoading(false);
    if (res.ok) {
      if (typeof window !== "undefined" && window.location.hash) history.replaceState(null, "", window.location.pathname + window.location.search);
      setLaunched(true);
    } else setError((await res.json().catch(() => ({}))).error || "Setup failed.");
  }

  if (launched) return <LaunchWizard />;

  return (
    <section className="container-page flex min-h-[80vh] items-center justify-center py-16">
      <form onSubmit={submit} className="card w-full max-w-md p-8">
        <label className="mb-4 block text-sm font-medium">Installation token<input className="field mt-1" type="password" autoComplete="off" required value={setupToken} onChange={e => setSetupToken(e.target.value)} /></label>
        <BrandMark size={48} />
        <h1 className="mt-4 font-display text-2xl font-bold text-brand">Welcome to EdgePress</h1>
        <p className="mt-1 text-sm text-ink-soft">Step 1 of 3: secure your admin. Then connect AI and build your site.</p>

        <label className="mt-6 block">
          <span className="mb-1.5 block text-sm font-medium text-ink">Site name</span>
          <input className="field" value={siteName} placeholder="e.g. Acme Studio" onChange={(e) => setSiteName(e.target.value)} autoFocus />
        </label>
        <label className="mt-4 block">
          <span className="mb-1.5 block text-sm font-medium text-ink">Choose an admin password</span>
          <input type="password" className="field" value={password} placeholder="At least 12 characters" autoComplete="new-password" minLength={12} maxLength={1024} required onChange={(e) => setPassword(e.target.value)} />
        </label>
        <PasswordMeter value={password} avoid={[siteName, "edgepress", typeof window === "undefined" ? "" : location.hostname.split(".")[0]]} />
        <label className="mt-4 block">
          <span className="mb-1.5 block text-sm font-medium text-ink">Confirm password</span>
          <input type="password" className="field" value={confirm} placeholder="Repeat your password" onChange={(e) => setConfirm(e.target.value)} />
          {confirm && <span className={"mt-1 block text-xs " + (confirm === password ? "text-emerald-700" : "text-red-600")}>{confirm === password ? "\u2713 Passwords match" : "Passwords do not match yet"}</span>}
        </label>

        {error && <p className="mt-3 text-sm font-medium text-red-600">{error}</p>}
        <button type="submit" disabled={loading || password.length < 12 || password !== confirm} className="btn-primary mt-6 w-full">
          {loading ? "Setting up…" : "Secure my admin and continue"}
        </button>
        <p className="mt-3 text-center text-xs text-ink-soft">You can change everything later in the admin panel.</p>
      </form>
    </section>
  );
}
