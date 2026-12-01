import "server-only";
import { emailApiKey } from "./outbound";
import { getBooking, getBookings, getBookingConfig, markBookingEmail, markBookingEmailFailure, type Booking } from "./booking-store";
import { serial } from "./serial";
/** `snapshot` lets a batch run pass the bookings it already loaded (no re-read per booking). */
export async function sendBookingMail(b: Booking, event: "confirmation"|"reminder"|"thanks", snapshot?: Booking): Promise<boolean> {
  return serial(`booking-email:${b.id}:${event}`,async()=>{
    const current=snapshot ?? await getBooking(b.id);
    if (!current || current.emailSent?.includes(event) || current.emailSent?.includes(`failed:${event}`) || (current.emailFailures?.[event]?.next ?? 0) > Date.now() || (event === "thanks" ? current.status !== "completed" : current.status !== "confirmed")) return false;
    const apiKey=emailApiKey(); if (!apiKey || !process.env.LEAD_NOTIFY_FROM) return false;
    const label=event==="confirmation"?"Appointment confirmed":event==="reminder"?"Appointment reminder":"Thank you for visiting";
    const text=`Hello ${b.name},\n${label}\n${b.service??"Appointment"}${b.staffName?` · ${b.staffName}`:""} · ${b.slot.replace("T"," ")} (${b.timeZone??"UTC"})`;
    try {
      const res=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:`Bearer ${apiKey}`,"Content-Type":"application/json","Idempotency-Key":`ep-booking-${b.id}-${event}`},body:JSON.stringify({from:process.env.LEAD_NOTIFY_FROM,to:b.email,subject:label,text}),signal:AbortSignal.timeout(10000)});
      if (!res.ok) { await markBookingEmailFailure(b.id, event); return false; }
      await markBookingEmail(b.id,event); return true;
    } catch { await markBookingEmailFailure(b.id, event).catch(() => {}); return false; }
  });
}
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
  } return sent;
}
