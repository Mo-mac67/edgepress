import "server-only";
import { randomUUID } from "node:crypto";
import { atomicUpdate, listJsonDocs, readJsonDoc, writeJsonDoc } from "./storage";

/** Single-business appointment engine. Reservation writes require a transactional
 * adapter; legacy KV is deliberately read-only for reservations. Stored slots
 * use business-local wall time; full DST disambiguation is not implemented. */

export interface DayHours {
  start: string; // "09:00"
  end: string; // "17:00"
}
export interface BookingConfig {
  enabled: boolean;
  timeZone?: string;
  bufferMinutes?: number;
  blockedDates?: string[];
  services?: { id: string; name: string; duration: number; price: number }[];
  reminderHours?: number;
  slotMinutes: number;
  /** Weekday 0 (Sun) … 6 (Sat) → hours, or null = closed. */
  days: Record<string, DayHours | null>;
}
export interface Booking {
  id: string;
  /** "YYYY-MM-DDTHH:MM" — site-local wall time. */
  slot: string;
  name: string;
  email: string;
  note?: string;
  status: "confirmed" | "cancelled" | "completed" | "no-show";
  duration?: number;
  buffer?: number;
  service?: string;
  emailSent?: string[];
  /** Failed send attempts per event, with the time the next retry is allowed. */
  emailFailures?: Record<string, { count: number; next: number }>;
  timeZone?: string;
  createdAt: string;
}

const CONFIG_KEY = "booking-config.json";
const BOOKINGS_KEY = "bookings.json";
const ITEM_PREFIX = "booking-item-";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const DEFAULT_BOOKING_CONFIG: BookingConfig = {
  enabled: false,
  timeZone: "UTC", bufferMinutes: 0, blockedDates: [], services: [], reminderHours: 24,
  slotMinutes: 30,
  days: { "0": null, "1": { start: "09:00", end: "17:00" }, "2": { start: "09:00", end: "17:00" }, "3": { start: "09:00", end: "17:00" }, "4": { start: "09:00", end: "17:00" }, "5": { start: "09:00", end: "17:00" }, "6": null },
};

export async function getBookingConfig(): Promise<BookingConfig> {
  const cfg = await readJsonDoc<BookingConfig | null>(CONFIG_KEY, null);
  return cfg ? { ...DEFAULT_BOOKING_CONFIG, ...cfg, days: { ...DEFAULT_BOOKING_CONFIG.days, ...cfg.days } } : DEFAULT_BOOKING_CONFIG;
}

export async function saveBookingConfig(input: Partial<BookingConfig>): Promise<BookingConfig> {
  const cur = await getBookingConfig();
  const next: BookingConfig = {
    enabled: typeof input.enabled === "boolean" ? input.enabled : cur.enabled,
    slotMinutes: [15, 30, 45, 60, 90, 120].includes(Number(input.slotMinutes)) ? Number(input.slotMinutes) : cur.slotMinutes,
    days: cur.days,
    timeZone: validZone(input.timeZone) ? input.timeZone : cur.timeZone,
    bufferMinutes: Number.isInteger(input.bufferMinutes) && input.bufferMinutes! >= 0 && input.bufferMinutes! <= 120 ? input.bufferMinutes : cur.bufferMinutes,
    blockedDates: Array.isArray(input.blockedDates) ? input.blockedDates.filter(validDate).slice(0,365) : cur.blockedDates,
    services: Array.isArray(input.services) ? input.services.filter(x => x && /^[a-z0-9-]{1,50}$/.test(x.id) && typeof x.name === "string" && x.name.length <= 100 && Number.isInteger(x.duration) && x.duration >= 5 && x.duration <= 480 && Number.isFinite(x.price) && x.price >= 0).slice(0,50) : cur.services,
    reminderHours: Number.isInteger(input.reminderHours) && input.reminderHours! >= 1 && input.reminderHours! <= 168 ? input.reminderHours : cur.reminderHours,

  };
  if (input.days && typeof input.days === "object") {
    const days: BookingConfig["days"] = { ...cur.days };
    for (const k of ["0", "1", "2", "3", "4", "5", "6"]) {
      const v = (input.days as Record<string, DayHours | null>)[k];
      if (v === null) days[k] = null;
      else if (v && TIME_RE.test(v.start) && TIME_RE.test(v.end) && v.start < v.end) days[k] = { start: v.start, end: v.end };
    }
    next.days = days;
  }
  if (next.enabled && process.env.EDGEPRESS_STORAGE === "kv") throw new Error("Booking requires transactional storage (D1, SQLite, PostgreSQL or filesystem)");
  await writeJsonDoc(CONFIG_KEY, next);
  return next;
}

/** All slot start times ("HH:MM") the config allows on a weekday. Pure. */
export function slotGrid(config: BookingConfig, weekday: number): string[] {
  const hours = config.days[String(weekday)];
  if (!hours) return [];
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const pad = (n: number) => String(n).padStart(2, "0");
  const out: string[] = [];
  for (let m = toMin(hours.start); m + config.slotMinutes <= toMin(hours.end); m += config.slotMinutes) {
    out.push(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
  }
  return out;
}

/** Deterministic double-booking resolution: earliest createdAt (then id)
 *  wins per slot; every other confirmed booking of that slot is cancelled. */
export function resolveConflicts(bookings: Booking[]): Booking[] {
  const winners = new Map<string, Booking>();
  for (const b of bookings) {
    if (b.status !== "confirmed") continue;
    const w = winners.get(b.slot);
    if (!w || b.createdAt < w.createdAt || (b.createdAt === w.createdAt && b.id < w.id)) winners.set(b.slot, b);
  }
  return bookings.map((b) => (b.status === "confirmed" && winners.get(b.slot) !== b ? { ...b, status: "cancelled" as const } : b));
}

const V2_KEY = "bookings-v23.json";
function validZone(value: unknown): value is string { if (typeof value !== "string") return false; try { new Intl.DateTimeFormat("en", {timeZone:value}); return true; } catch { return false; } }
function validDate(value: unknown): value is string { if (typeof value !== "string" || !DATE_RE.test(value)) return false; const d = new Date(value + "T00:00:00Z"); return Number.isFinite(+d) && d.toISOString().slice(0,10) === value; }
function localNow(zone: string): string { const p = new Intl.DateTimeFormat("sv-SE", { timeZone:zone, year:"numeric", month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit", hourCycle:"h23" }).format(new Date()); return p.replace(" ","T").slice(0,16); }
const minutes = (v: string) => Number(v.slice(0,2))*60+Number(v.slice(3,5));
function zoneOffsetMs(zone: string, instant: number): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(instant)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(instant / 1000) * 1000;
}
/** False for local times skipped by a daylight-saving jump (e.g. 02:30 on the spring-forward day). */
export function wallTimeExists(zone: string, date: string, time: string): boolean {
  const wall = Date.parse(`${date}T${time}:00Z`);
  for (const probe of [wall, wall - zoneOffsetMs(zone, wall)]) {
    const instant = wall - zoneOffsetMs(zone, probe);
    if (instant + zoneOffsetMs(zone, instant) === wall) return true;
  }
  return false;
}
export async function getBookings(): Promise<Booking[]> {
  const current = await readJsonDoc<Booking[] | null>(V2_KEY, null);
  if (current) return current.sort((a,b)=>a.slot.localeCompare(b.slot));
  const legacy=await readJsonDoc<Booking[]>(BOOKINGS_KEY,[]);
  const map=new Map(legacy.map(b=>[b.id,b]));
  for (const key of await listJsonDocs(ITEM_PREFIX)) { const b=await readJsonDoc<Booking|null>(key,null); if(b&&!map.has(b.id))map.set(b.id,b); }
  return resolveConflicts([...map.values()]).sort((a,b)=>a.slot.localeCompare(b.slot));
}
async function seed(): Promise<Booking[]> { return await getBookings(); }
function available(cfg: BookingConfig, all: Booking[], date: string, serviceId?: string): string[] {
  if (!validDate(date) || !cfg.enabled || cfg.blockedDates?.includes(date) || process.env.EDGEPRESS_STORAGE === "kv") return [];
  const service = cfg.services?.find(x=>x.id===serviceId);
  if (serviceId && !service) return [];
  const duration = service?.duration ?? cfg.slotMinutes;
  const buffer = cfg.bufferMinutes ?? 0;
  const day = cfg.days[String(new Date(date+"T00:00:00Z").getUTCDay())];
  if (!day) return [];
  const now = localNow(cfg.timeZone ?? "UTC");
  const end = minutes(day.end);
  return slotGrid(cfg,new Date(date+"T00:00:00Z").getUTCDay()).filter(t=> {
    const m = minutes(t);
    // The service must finish by closing time; the trailing buffer may run past it. Skip wall times that do
    // not exist in the business time zone (the hour lost when clocks spring forward).
    if (`${date}T${t}` <= now || m+duration>end || !wallTimeExists(cfg.timeZone ?? "UTC", date, t)) return false;
    return !all.some(b=>b.status === "confirmed" && b.slot.startsWith(date) && m < minutes(b.slot.slice(11))+(b.duration??cfg.slotMinutes)+(b.buffer??0) && m+duration+buffer > minutes(b.slot.slice(11)));
  });
}
export async function freeSlots(date: string, serviceId?: string): Promise<string[]> { return available(await getBookingConfig(), await getBookings(), date, serviceId); }
export async function createBooking(input: { date: string; time: string; name: string; email: string; note?: string; serviceId?: string }): Promise<Booking | {error:string}> {
  const cfg = await getBookingConfig();
  const name = String(input.name??"").trim().slice(0,80), email = String(input.email??"").trim().toLowerCase().slice(0,120);
  if (name.length<2 || !EMAIL_RE.test(email)) return {error:"Enter your name and a valid email"};
  if (!validDate(input.date) || !TIME_RE.test(input.time) || !cfg.enabled || process.env.EDGEPRESS_STORAGE === "kv") return {error:"Booking unavailable"};
  const service = cfg.services?.find(x=>x.id===input.serviceId);
  const booking: Booking = {id:randomUUID(), slot:`${input.date}T${input.time}`, name,email,note:String(input.note??"").slice(0,500),status:"confirmed",createdAt:new Date().toISOString(),duration:service?.duration??cfg.slotMinutes,buffer:cfg.bufferMinutes??0,service:service?.name,timeZone:cfg.timeZone??"UTC",emailSent:[]};
  return atomicUpdate<Booking[], Booking|{error:string}>(V2_KEY, await seed(), all=> {
    if (!available(cfg,all,input.date,input.serviceId).includes(input.time)) return {next:all,result:{error:"That slot is not available"}};
    return {next:[...all,booking],result:booking};
  });
}
export async function updateBookingStatus(id:string,status:Booking["status"]): Promise<boolean> {
  if (process.env.EDGEPRESS_STORAGE === "kv") return false;
  return atomicUpdate<Booking[],boolean>(V2_KEY,await seed(),all=>{
    const found=all.some(x=>x.id===id && x.status==="confirmed");
    return {next:all.map(x=>found&&x.id===id?{...x,status}:x),result:found};
  });
}
export async function cancelBooking(id:string):Promise<boolean> { return updateBookingStatus(id,"cancelled"); }
/** Records a failed send with exponential backoff (15 min doubling, max 24 h); after 6 failures the event is
 *  marked "failed:<event>" and never retried, so a bad address cannot loop forever. */
export async function markBookingEmailFailure(id: string, event: string): Promise<void> {
  await atomicUpdate<Booking[], null>(V2_KEY, await seed(), all => ({ next: all.map(b => {
    if (b.id !== id) return b;
    const f = b.emailFailures?.[event] ?? { count: 0, next: 0 };
    const count = f.count + 1;
    if (count >= 6) return { ...b, emailSent: [...new Set([...(b.emailSent ?? []), `failed:${event}`])] };
    return { ...b, emailFailures: { ...(b.emailFailures ?? {}), [event]: { count, next: Date.now() + Math.min(24 * 3600000, 15 * 60000 * 2 ** (count - 1)) } } };
  }), result: null }));
}
export async function markBookingEmail(id:string,event:string):Promise<void> {
  await atomicUpdate<Booking[],null>(V2_KEY,await seed(),all=>({next:all.map(b=>b.id===id?{...b,emailSent:[...new Set([...(b.emailSent??[]),event])]}:b),result:null}));
}
