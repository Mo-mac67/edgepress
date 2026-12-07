"use client";
import { useState, useSyncExternalStore } from "react";
import PasswordMeter from "./PasswordMeter";
import { BrandMark } from "@/components/BrandMark";

// The token is in the address fragment, which only the browser has: the server renders without it and the browser
// fills it in after hydration (a useState initializer would leave the server's disabled button in place).
const onHashChange = (cb: () => void) => { window.addEventListener("hashchange", cb); return () => window.removeEventListener("hashchange", cb); };
const hashToken = () => /(?:^|[#&])token=([\w-]+)/.exec(window.location.hash)?.[1] ?? "";

/** 4.1.1: the owner's new password, with the one-time token the toolkit put in the address (#token=…). */
export function OwnerResetForm({ lang }: { lang: string }) {
  const token = useSyncExternalStore(onHashChange, hashToken, () => "");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [off2fa, setOff2fa] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ username: string; adminPath: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (password.length < 12) return setError("Use at least 12 characters.");
    if (password !== confirm) return setError("The two passwords are not the same.");
    setBusy(true);
    const res = await fetch("/api/admin/owner-reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, password, disable2fa: off2fa }) }).catch(() => null);
    const d = await res?.json().catch(() => ({}));
    setBusy(false);
    if (res?.ok && d?.ok) { history.replaceState(null, "", window.location.pathname); setDone({ username: d.username ?? "", adminPath: d.adminPath ?? "admin" }); return; }
    if (d?.error) return setError(String(d.error));
    setError("The password could not be changed.");
  }

  if (done) {
    return (
      <div className="admin-ui ep3 az-signin">
        <section className="container-page flex min-h-[70vh] items-center justify-center py-16">
          <div className="card w-full max-w-sm p-7" data-testid="owner-reset-done">
            <BrandMark size={44} />
            <h1 className="mt-4 font-display text-xl font-bold text-brand">Password changed</h1>
            <p className="mt-2 text-sm text-ink-soft">Every session was signed out. Sign in with the new password.</p>
            <p className="mt-3 text-sm">Username: {done.username ? <b data-testid="owner-reset-username">{done.username}</b> : <span>leave it empty</span>}</p>
            <a className="btn-primary mt-5 block w-full text-center" href={`/${lang}/${done.adminPath}`}>Go to sign-in: /{lang}/{done.adminPath}</a>
          </div>
        </section>
      </div>
    );
  }
  return (
    <div className="admin-ui ep3 az-signin">
      <section className="container-page flex min-h-[70vh] items-center justify-center py-16">
        <form onSubmit={submit} className="card w-full max-w-sm p-7" data-testid="owner-reset">
          <BrandMark size={44} />
          <h1 className="mt-4 font-display text-xl font-bold text-brand">New owner password</h1>
          <p className="mt-1 text-sm text-ink-soft">Opened by the EdgePress toolkit. This link works once and expires soon.</p>
          {!token && <p className="mt-3 text-sm font-medium text-red-600">This page needs the link the toolkit opened (it ends with #token=…).</p>}
          <label className="mt-5 block">
            <span className="mb-1.5 block text-sm font-medium text-ink-soft">New password</span>
            <input type="password" autoComplete="new-password" className="field" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
          </label>
          <PasswordMeter value={password} />
          <label className="mt-3 block">
            <span className="mb-1.5 block text-sm font-medium text-ink-soft">Again</span>
            <input type="password" autoComplete="new-password" className="field" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </label>
          <label className="mt-3 flex items-start gap-2 text-sm">
            <input type="checkbox" checked={off2fa} onChange={(e) => setOff2fa(e.target.checked)} />
            <span>Also turn off two-factor sign-in (when the authenticator app and recovery codes are lost)</span>
          </label>
          {error && <p className="mt-3 text-sm font-medium text-red-600" role="alert">{error}</p>}
          <button type="submit" disabled={busy || !token} className="btn-primary mt-5 w-full">{busy ? <span>Saving…</span> : <span>Set the new password</span>}</button>
        </form>
      </section>
    </div>
  );
}
