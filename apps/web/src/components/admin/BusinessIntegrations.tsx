"use client";

import { useState } from "react";
import { useAdminLoad } from "./use-admin-load";
import { useAdminUI } from "./ui";
import { Icon } from "./AdminIcon";
import { HelpLink } from "./HelpLink";

const t = (s: string) => s;
type Info = { google: { placeId: string; hasApiKey: boolean }; twilio: { connected: boolean; sid?: string; from?: string } };

/**
 * 4.0 Appointments › Settings: Google Business (review link, rating and recent Google reviews) and text messages
 * (Twilio). Keys and tokens are pasted here by the owner and never shown again.
 */
export function BusinessIntegrations({ sms, onSms }: { sms: boolean; onSms: (on: boolean) => void }) {
  const ui = useAdminUI();
  const [info, setInfo] = useState<Info | null>(null);
  const [placeId, setPlaceId] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [tw, setTw] = useState({ sid: "", token: "", from: "" });
  const [testTo, setTestTo] = useState("");
  const [busy, setBusy] = useState("");
  async function load(signal?: AbortSignal) {
    const r = await fetch("/api/admin/integrations", { signal }).catch(() => null);
    if (!r?.ok || signal?.aborted) return;
    const d = (await r.json()) as Info;
    setInfo(d); setPlaceId(d.google.placeId);
  }
  useAdminLoad(load);
  async function save(body: unknown, done: string) {
    setBusy("save");
    try {
      const r = await fetch("/api/admin/integrations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || t("Could not save"));
      setInfo(d); setApiKey(""); setTw({ sid: "", token: "", from: "" });
      ui.toast(done, "success");
    } catch (e) { ui.toast(e instanceof Error ? e.message : String(e), "error"); }
    finally { setBusy(""); }
  }
  async function testSms() {
    setBusy("test");
    try {
      const r = await fetch("/api/admin/sms-test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ to: testTo }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || t("The test message was not sent"));
      ui.toast(t("Test message sent"), "success");
    } catch (e) { ui.toast(e instanceof Error ? e.message : String(e), "error"); }
    finally { setBusy(""); }
  }
  if (!info) return null;
  return (
    <div className="space-y-4" data-testid="business-integrations">
      <div className="card space-y-3 p-5">
        <h3 className="flex flex-wrap items-center gap-3 font-semibold">{t("Google Business")} <HelpLink section="reviews" /></h3>
        <p className="text-sm text-ink-soft">{t("Your Place ID links customers straight to Google's review form (in the thank-you email and after they review you here). With a Places API key, the Google reviews block shows your Google rating and recent Google reviews, credited to Google.")}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-semibold">{t("Place ID")}
            <input className="field mt-1 font-mono text-xs" placeholder="ChIJ…" value={placeId} onChange={(e) => setPlaceId(e.target.value)} />
            <span className="mt-1 block text-xs font-normal text-ink-soft">{t("Find it with Google's Place ID Finder:")} <a className="underline" href="https://developers.google.com/maps/documentation/places/web-service/place-id" target="_blank" rel="noopener noreferrer">developers.google.com</a></span>
          </label>
          <label className="text-sm font-semibold">{t("Places API key (optional)")}
            <input className="field mt-1 font-mono text-xs" type="password" autoComplete="off" placeholder={info.google.hasApiKey ? t("Saved: paste a new key to replace it") : "AIza…"} value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
            <span className="mt-1 block text-xs font-normal text-ink-soft">{t("Google Cloud › APIs & Services: enable Places API (New), create a key and restrict it to that API. Google may bill for use beyond its free monthly amount: the site asks Google at most once a day.")}</span>
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-primary text-sm" disabled={!!busy} onClick={() => void save({ google: { placeId, ...(apiKey ? { apiKey } : {}) } }, t("Google Business saved"))}>{t("Save")}</button>
          {info.google.hasApiKey && <button type="button" className="btn-secondary text-sm" disabled={!!busy} onClick={() => void save({ google: { apiKey: "" } }, t("API key removed"))}>{t("Remove the API key")}</button>}
          {info.google.placeId && <a className="btn-secondary text-sm" href={`https://search.google.com/local/writereview?placeid=${encodeURIComponent(info.google.placeId)}`} target="_blank" rel="noopener noreferrer"><Icon name="link" size={14} />{t("Open your Google review link")}</a>}
        </div>
      </div>

      <div className="card space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex flex-wrap items-center gap-3 font-semibold">{t("Text messages (Twilio)")} <HelpLink section="sms" /></h3>
          {info.twilio.connected && <span className="az-state az-ok">{t("Connected")} · <span data-no-translate>{info.twilio.from}</span></span>}
        </div>
        <p className="text-sm text-ink-soft">{t("Customers who tick the box on the booking form get a text when their appointment is confirmed and before it. Replying STOP stops all messages to that number. Twilio charges per message.")}</p>
        {!info.twilio.connected || tw.sid || tw.token || tw.from ? (
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-sm font-semibold">{t("Account SID")}<input className="field mt-1 font-mono text-xs" placeholder="AC…" value={tw.sid} onChange={(e) => setTw({ ...tw, sid: e.target.value })} /></label>
            <label className="text-sm font-semibold">{t("Auth Token")}<input className="field mt-1 font-mono text-xs" type="password" autoComplete="off" value={tw.token} onChange={(e) => setTw({ ...tw, token: e.target.value })} /></label>
            <label className="text-sm font-semibold">{t("Send from")}<input className="field mt-1 font-mono text-xs" placeholder="+14165550123" value={tw.from} onChange={(e) => setTw({ ...tw, from: e.target.value })} /></label>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          {(!info.twilio.connected || tw.sid || tw.token || tw.from) && <button type="button" className="btn-primary text-sm" disabled={!!busy || !tw.sid || !tw.token || !tw.from} onClick={() => void save({ twilio: tw }, t("Twilio connected"))}>{t("Connect Twilio")}</button>}
          {info.twilio.connected && (
            <>
              <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={sms} onChange={(e) => onSms(e.target.checked)} />{t("Offer text messages on the booking form")}</label>
              <span className="grow" />
              <input className="field w-48 font-mono text-xs" aria-label={t("Phone number for a test message")} placeholder="+1…" value={testTo} onChange={(e) => setTestTo(e.target.value)} />
              <button type="button" className="btn-secondary text-sm" disabled={!!busy || testTo.length < 8} onClick={() => void testSms()}>{t("Send a test message")}</button>
              <button type="button" className="btn-secondary text-sm" disabled={!!busy} onClick={async () => { if (await ui.confirm({ title: t("Disconnect Twilio?"), message: t("No more text messages are sent. The SID and token are removed from this site."), confirmLabel: t("Disconnect"), danger: true })) void save({ twilio: null }, t("Twilio disconnected")); }}>{t("Disconnect")}</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
