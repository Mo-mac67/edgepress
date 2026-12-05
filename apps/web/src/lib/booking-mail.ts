import "server-only";
import { emailApiKey, resendFetch } from "./outbound";
import { bookingIcs, bookingToken, getBooking, getBookings, getBookingConfig, markBookingEmail, markBookingEmailFailure, markBookingSms, reviewToken, type Booking } from "./booking-store";
import { sendSms } from "./sms";
import { getIntegrations, googleReviewUrl } from "./integrations";
import { getSettings } from "./cms-store";
import { serial } from "./serial";
/** `snapshot` lets a batch run pass the bookings it already loaded (no re-read per booking). */
export async function sendBookingMail(b: Booking, event: "confirmation"|"reminder"|"thanks"|"cancelled", snapshot?: Booking): Promise<boolean> {
  return serial(`booking-email:${b.id}:${event}`,async()=>{
    const current=snapshot ?? await getBooking(b.id);
    const wanted = event === "thanks" ? "completed" : event === "cancelled" ? "cancelled" : "confirmed";
    if (!current || current.emailSent?.includes(event) || current.emailSent?.includes(`failed:${event}`) || (current.emailFailures?.[event]?.next ?? 0) > Date.now() || current.status !== wanted) return false;
    const apiKey=emailApiKey(); if (!apiKey || !process.env.LEAD_NOTIFY_FROM) return false;
    const m = bookingMessage(current, event, await siteName(), event === "thanks" ? await reviewLinks(current) : undefined);
    try {
      const res=await resendFetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:`Bearer ${apiKey}`,"Content-Type":"application/json","Idempotency-Key":`ep-booking-${b.id}-${event}`},body:JSON.stringify({from:process.env.LEAD_NOTIFY_FROM,to:b.email,subject:m.subject,text:m.text,...(m.ics?{attachments:[{filename:"appointment.ics",content:Buffer.from(m.ics).toString("base64"),content_type:"text/calendar"}]}:{})}),signal:AbortSignal.timeout(10000)});
      if (!res.ok) { await markBookingEmailFailure(b.id, event); return false; }
      await markBookingEmail(b.id,event); return true;
    } catch { await markBookingEmailFailure(b.id, event).catch(() => {}); return false; }
  });
}

/** 4.0: when the owner asks for reviews, the thank-you email links the review form (and Google's, for everyone). */
async function reviewLinks(b: Booking): Promise<{ review?: string; google?: string } | undefined> {
  const cfg = await getBookingConfig();
  const origin = process.env.SITE_URL?.replace(/\/$/, "");
  if (!cfg.askReview || !origin) return undefined;
  const placeId = (await getIntegrations().catch(() => ({ google: undefined }))).google?.placeId;
  return { review: `${origin}/${b.locale ?? "en"}/review/${b.id}?t=${reviewToken(b.id)}`, ...(placeId ? { google: googleReviewUrl(placeId) } : {}) };
}

/** 4.0: a text message for a customer who asked for them (once per event; a refusal is not retried). */
export async function sendBookingSms(b: Booking, event: "confirmation" | "reminder", snapshot?: Booking): Promise<boolean> {
  return serial(`booking-sms:${b.id}:${event}`, async () => {
    const current = snapshot ?? (await getBooking(b.id));
    if (!current?.sms || !current.phone || current.status !== "confirmed" || current.smsSent?.some((e) => e === event || e === `failed:${event}`)) return false;
    if (!(await getBookingConfig()).sms) return false;
    const r = await sendSms(current.phone, smsMessage(current, event, await siteName()));
    await markBookingSms(b.id, r.ok ? event : `failed:${event}`);
    return r.ok;
  });
}

/** The text of a confirmation or reminder message, in the customer's language. Pure apart from SITE_URL. */
export function smsMessage(b: Booking, event: "confirmation" | "reminder", site: string): string {
  const lang = b.locale === "fa" || b.locale === "fr" ? b.locale : "en";
  const origin = process.env.SITE_URL?.replace(/\/$/, "");
  const manage = origin ? `${origin}/${b.locale ?? "en"}/booking/${b.id}?t=${bookingToken(b.id)}` : "";
  const when = formatSlot(b, lang);
  const T = SMS[lang];
  return [`${site}: ${event === "confirmation" ? T.confirmed : T.reminder} ${when}.`, manage ? `${T.manage} ${manage}` : "", T.stop].filter(Boolean).join(" ");
}
const SMS = {
  en: { confirmed: "your appointment is confirmed for", reminder: "a reminder of your appointment on", manage: "Change or cancel:", stop: "Reply STOP to opt out." },
  fr: { confirmed: "votre rendez-vous est confirmé pour le", reminder: "rappel de votre rendez-vous le", manage: "Modifier ou annuler :", stop: "Répondez STOP pour ne plus recevoir de messages." },
  fa: { confirmed: "نوبت شما ثبت شد برای", reminder: "یادآوری نوبت شما در", manage: "تغییر یا لغو:", stop: "برای لغو پیامک‌ها STOP بفرستید." },
} as const;

async function siteName(): Promise<string> {
  try { const s = await getSettings(); return (s.brandName as string) || "EdgePress"; } catch { return "EdgePress"; }
}

/** 3.8: the email text in the customer's language (English, French or Persian), with the manage link and a
 *  calendar file. Pure apart from SITE_URL, so tests can read the exact text. */
export function bookingMessage(b: Booking, event: "confirmation"|"reminder"|"thanks"|"cancelled", site: string, links?: { review?: string; google?: string }): { subject: string; text: string; ics?: string } {
  const lang = b.locale === "fa" || b.locale === "fr" ? b.locale : "en";
  const L = MAIL[lang];
  const origin = process.env.SITE_URL?.replace(/\/$/, "");
  const manage = origin ? `${origin}/${b.locale ?? "en"}/booking/${b.id}?t=${bookingToken(b.id)}` : "";
  const when = formatSlot(b, lang);
  const what = `${b.service ?? L.appointment}${b.staffName ? ` · ${b.staffName}` : ""}`;
  const subject = `${L.subject[event]} · ${site}`;
  const lines = [`${L.hello} ${b.name},`, "", L.subject[event], `${what}`, when, ""];
  if (event !== "thanks" && event !== "cancelled" && manage) lines.push(L.manage, manage, "");
  if (event === "thanks" && links?.review) lines.push(L.review, links.review, "");
  if (event === "thanks" && links?.google) lines.push(L.google, links.google, "");
  lines.push(site);
  return { subject, text: lines.join("\n"), ...(event === "confirmation" || event === "reminder" ? { ics: bookingIcs(b, { siteName: site, url: manage || undefined }) } : {}) };
}

/** "Tuesday, 2 December 2026, 09:00 (America/Toronto)" in the customer's language; Persian uses its own calendar. */
export function formatSlot(b: Pick<Booking, "slot" | "timeZone">, lang: string): string {
  const d = new Date(`${b.slot}:00Z`);
  const loc = lang === "fa" ? "fa-IR" : lang === "fr" ? "fr-CA" : "en-CA";
  const date = new Intl.DateTimeFormat(loc, { timeZone: "UTC", weekday: "long", year: "numeric", month: "long", day: "numeric" }).format(d);
  const time = new Intl.DateTimeFormat(loc, { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
  return `${date}, ${time} (${b.timeZone ?? "UTC"})`;
}

const MAIL = {
  en: { hello: "Hello", appointment: "Appointment", manage: "To change or cancel your appointment:", review: "How was your visit? We would love to hear from you (it takes a minute):", google: "You can also review us on Google:", subject: { confirmation: "Appointment confirmed", reminder: "Appointment reminder", thanks: "Thank you for visiting", cancelled: "Appointment cancelled" } },
  fr: { hello: "Bonjour", appointment: "Rendez-vous", manage: "Pour modifier ou annuler votre rendez-vous :", review: "Comment s'est passée votre visite ? Votre avis nous intéresse (une minute) :", google: "Vous pouvez aussi nous laisser un avis sur Google :", subject: { confirmation: "Rendez-vous confirmé", reminder: "Rappel de rendez-vous", thanks: "Merci de votre visite", cancelled: "Rendez-vous annulé" } },
  fa: { hello: "سلام", appointment: "نوبت", manage: "برای تغییر یا لغو نوبت:", review: "مراجعه‌تان چطور بود؟ خوشحال می‌شویم نظرتان را بدانیم (یک دقیقه):", google: "می‌توانید در گوگل هم برای ما نظر بنویسید:", subject: { confirmation: "نوبت شما ثبت شد", reminder: "یادآوری نوبت", thanks: "از مراجعه‌ی شما سپاسگزاریم", cancelled: "نوبت لغو شد" } },
} as const;

export async function runBookingMail():Promise<number> {
  if (process.env.EDGEPRESS_STORAGE==="kv") return 0;
  const cfg=await getBookingConfig(); let sent=0;
  const now=new Date();
  // Recent and upcoming bookings only: reminders look ahead, thank-you notes go out after completed visits.
  const since=new Date(Date.now()-14*86400000).toISOString().slice(0,10);
  // At most a few emails per run: each send is an outside request plus a few database queries, and the
  // Workers Free plan allows 50 of those per run. The rest go out on the next run, 15 minutes later.
  const MAX_PER_RUN=5;
  for (const b of (await getBookings({from:since})).filter(b=>b.status==="confirmed"||b.status==="completed").slice(0,2000)) {
    if (sent>=MAX_PER_RUN) break;
    if (b.status==="completed") { if (await sendBookingMail(b,"thanks",b)) sent++; continue; }
    const wall=new Intl.DateTimeFormat("sv-SE",{timeZone:b.timeZone??cfg.timeZone??"UTC",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(now).replace(" ","T");
    const remaining=Date.parse(b.slot+"Z")-Date.parse(wall+"Z");
    if (remaining>0 && !b.emailSent?.includes("confirmation") && await sendBookingMail(b,"confirmation",b)) sent++;
    if (remaining>0 && remaining<=(cfg.reminderHours??24)*3600000 && await sendBookingMail(b,"reminder",b)) sent++;
    // 4.0: text messages for customers who asked for them (Twilio).
    if (cfg.sms && b.sms && b.phone) {
      if (remaining>0 && !b.smsSent?.some(e=>e.endsWith("confirmation")) && await sendBookingSms(b,"confirmation",b)) sent++;
      if (remaining>0 && remaining<=(cfg.reminderHours??24)*3600000 && await sendBookingSms(b,"reminder",b)) sent++;
    }
  } return sent;
}
