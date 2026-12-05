import "server-only";
import { getIntegrations } from "./integrations";
import { readJsonDoc, writeJsonDoc } from "./storage";
import { serial } from "./serial";
import { isStaging } from "./staging";
import { stagingList } from "./outbound";

/**
 * 4.0 text messages through Twilio (the owner's account, Appointments › Settings). Only to customers who ticked the
 * box when booking. A number that replied STOP (Twilio refuses it with error 21610) is remembered and never sent to
 * again; "START" from the customer lifts it on Twilio's side, and the next booking with a tick sends again.
 */
const OPTOUT_KEY = "sms-optout.json";

/** "+14165550123", or "" when it cannot be a mobile number in international format. */
export function normalizePhone(raw: unknown): string {
  const s = String(raw ?? "").trim().replace(/[\s().-]/g, "");
  const intl = s.startsWith("00") ? `+${s.slice(2)}` : s;
  return /^\+[1-9]\d{7,14}$/.test(intl) ? intl : "";
}

export async function smsReady(): Promise<boolean> {
  return !!(await getIntegrations().catch(() => ({ twilio: undefined }))).twilio;
}

export type SmsResult = { ok: true; sid: string } | { ok: false; error: string; optedOut?: boolean };

export async function sendSms(to: string, body: string): Promise<SmsResult> {
  const phone = normalizePhone(to);
  if (!phone) return { ok: false, error: "Not a phone number in international format (+1…)" };
  // 4.1: a staging copy texts only the test numbers listed in EDGEPRESS_STAGING_SMS_TO, never a customer.
  if (isStaging() && !stagingList("EDGEPRESS_STAGING_SMS_TO").includes(phone)) return { ok: false, error: "Staging copy: text messages go only to the test numbers (EDGEPRESS_STAGING_SMS_TO)" };
  const tw = (await getIntegrations()).twilio;
  if (!tw) return { ok: false, error: "Twilio is not connected" };
  const optOut = await readJsonDoc<string[]>(OPTOUT_KEY, []);
  if (optOut.includes(phone)) return { ok: false, error: "This number asked not to get messages (STOP)", optedOut: true };
  const form = new URLSearchParams({ To: phone, Body: body.slice(0, 640), ...(tw.from.startsWith("MG") ? { MessagingServiceSid: tw.from } : { From: tw.from }) });
  try {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${tw.sid}/Messages.json`, {
      method: "POST",
      headers: { Authorization: `Basic ${btoa(`${tw.sid}:${tw.token}`)}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      signal: AbortSignal.timeout(10000),
    });
    const d = (await res.json().catch(() => ({}))) as { sid?: string; code?: number; message?: string };
    if (res.ok && d.sid) return { ok: true, sid: d.sid };
    if (d.code === 21610) {
      await serial(OPTOUT_KEY, async () => { const list = await readJsonDoc<string[]>(OPTOUT_KEY, []); if (!list.includes(phone)) await writeJsonDoc(OPTOUT_KEY, [...list, phone].slice(-5000)); });
      return { ok: false, error: "This number replied STOP", optedOut: true };
    }
    return { ok: false, error: d.message ? `Twilio: ${d.message}` : `Twilio: HTTP ${res.status}` };
  } catch {
    return { ok: false, error: "Twilio did not answer" };
  }
}
