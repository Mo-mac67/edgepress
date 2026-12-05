import "server-only";
import { isStaging } from "./staging";
import { isSandbox } from "./sandbox";

/**
 * One gate for "may this instance reach the outside world?".
 *
 * Every email sender already degrades gracefully when there's no API key — it
 * logs what it would have sent and returns. Withholding the key in sandbox mode
 * reuses that path exactly, so a stranger poking at the demo can't email real
 * people, and no sender needs its own sandbox branch. A sender added later
 * picks the behaviour up for free by asking here for the key.
 */
export function emailApiKey(): string | undefined {
  if (isSandbox()) return undefined;
  // 4.1: a staging copy sends email only when test recipients are listed, and then only to them (resendFetch).
  if (isStaging() && !stagingList("EDGEPRESS_STAGING_EMAIL_TO").length) return undefined;
  return process.env.RESEND_API_KEY || undefined;
}

/** The test recipients a staging copy may reach (comma-separated in the variable), lower-case. */
export function stagingList(name: "EDGEPRESS_STAGING_EMAIL_TO" | "EDGEPRESS_STAGING_SMS_TO"): string[] {
  return (process.env[name] ?? "").split(",").map((x) => x.trim().toLowerCase().replace(/[\s().-]/g, (c) => (name === "EDGEPRESS_STAGING_SMS_TO" ? "" : c))).filter(Boolean);
}

/**
 * Every email goes through here (4.1). On a staging copy the recipients (to, cc, bcc; each message of a batch) are
 * cut down to EDGEPRESS_STAGING_EMAIL_TO: a message for anyone else is not sent (answered as skipped), so a
 * rehearsal with real customer data can never email a real customer.
 */
export async function resendFetch(url: string, init: RequestInit): Promise<Response> {
  if (!isStaging()) return fetch(url, init);
  const allowed = stagingList("EDGEPRESS_STAGING_EMAIL_TO");
  const keep = (v: unknown) => (Array.isArray(v) ? v : v === undefined ? [] : [v]).map(String).filter((a) => allowed.includes(a.trim().toLowerCase().replace(/^.*<([^>]+)>$/, "$1")));
  const limit = (m: Record<string, unknown>) => {
    const to = keep(m.to);
    return to.length ? { ...m, to, cc: keep(m.cc), bcc: keep(m.bcc) } : null;
  };
  let body: unknown;
  try { body = JSON.parse(String(init.body ?? "")); } catch { return new Response(JSON.stringify({ error: "staging: unreadable email" }), { status: 400 }); }
  const out = Array.isArray(body) ? body.map((m) => limit(m as Record<string, unknown>)).filter(Boolean) : limit(body as Record<string, unknown>);
  if (!out || (Array.isArray(out) && !out.length)) return new Response(JSON.stringify({ id: "staging-skipped", skipped: true }), { status: 200, headers: { "Content-Type": "application/json" } });
  return fetch(url, { ...init, body: JSON.stringify(out) });
}
