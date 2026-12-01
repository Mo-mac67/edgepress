import "server-only";
import { randomUUID } from "node:crypto";
import { atomicUpdate, deleteJsonDocs, listJsonDocs, readJsonDoc, readJsonDocs, restoreJsonDocs, writeJsonDoc } from "./storage";
import { claimKeys, claimRows, queryRecords, releaseClaims } from "@edgepress/core/record-store";

/** Appointment engine (3.4): one document per booking (`bkg.<id>.json`), staff/resources, and unique time
 * claims so two requests can never take the same time, even at the same instant. Slots are business-local
 * wall time; times skipped by a daylight-saving jump are never offered. Reservation writes need transactional
 * storage (D1, SQLite, PostgreSQL or the filesystem); eventually consistent KV is read-only for reservations. */

export interface DayHours {
  start: string; // "09:00"
  end: string; // "17:00"
}
export interface BookingConfig {
  enabled: boolean;
  timeZone?: string;
  bufferMinutes?: number;
  blockedDates?: string[];
  services?: { id: string; name: string; duration: number; price: number; /** deposit in major units, taken with Stripe at booking */ deposit?: number }[];
  /** Staff or resources (rooms, chairs). Empty = one calendar. */
  staff?: { id: string; name: string; /** service ids this person offers; empty = all */ services?: string[] }[];
  /** Currency of service deposits. */
  depositCurrency?: string;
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
  /** "pending" holds the time while a deposit is paid (until `expiresAt`). */
  status: "pending" | "confirmed" | "cancelled" | "completed" | "no-show";
  staff?: string;
  staffName?: string;
  deposit?: { amount: number; currency: string; paid?: boolean; sessionId?: string };
  expiresAt?: string;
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
    services: Array.isArray(input.services) ? input.services.filter(x => x && /^[a-z0-9-]{1,50}$/.test(x.id) && typeof x.name === "string" && x.name.length <= 100 && Number.isInteger(x.duration) && x.duration >= 5 && x.duration <= 480 && Number.isFinite(x.price) && x.price >= 0)
      .map(x => ({ id: x.id, name: x.name, duration: x.duration, price: x.price, ...(Number.isFinite(x.deposit) && x.deposit! >= 0.5 && x.deposit! <= 100000 ? { deposit: Math.round(x.deposit! * 100) / 100 } : {}) })).slice(0,50) : cur.services,
    staff: Array.isArray(input.staff) ? input.staff.filter(x => x && /^[a-z0-9-]{1,50}$/.test(x.id) && typeof x.name === "string" && x.name.trim() && x.name.length <= 80)
      .map(x => ({ id: x.id, name: x.name.trim(), ...(Array.isArray(x.services) && x.services.length ? { services: x.services.filter(id => typeof id === "string").slice(0, 50) } : {}) })).slice(0, 30) : cur.staff,
    depositCurrency: ["usd", "cad", "eur", "gbp"].includes(String(input.depositCurrency)) ? input.depositCurrency : (cur.depositCurrency ?? "usd"),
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
// ─── Storage ─────────────────────────────────────────────
const itemKey = (id: string) => `bkg.${id}.json`;
const LEGACY_KEYS = [V2_KEY, BOOKINGS_KEY];

/** Bookings from before 3.4 (one aggregate document, or older per-item records), until migrated. */
async function legacyBookings(): Promise<Booking[] | null> {
  // Two queries once migrated: both aggregates in one read, plus the (empty) list of oldest-format items.
  const [aggregates, items] = await Promise.all([readJsonDocs<Booking[] | null>([V2_KEY, BOOKINGS_KEY]), listJsonDocs(ITEM_PREFIX)]);
  const current = aggregates.get(V2_KEY);
  if (current) return current;
  const old = aggregates.get(BOOKINGS_KEY) ?? null;
  if (!old && !items.length) return null;
  const map = new Map((old ?? []).map(b => [b.id, b]));
  const values = await readJsonDocs<Booking | null>(items);
  for (const b of values.values()) if (b && !map.has(b.id)) map.set(b.id, b);
  return resolveConflicts([...map.values()]);
}
async function mergeLegacy(items: Booking[]): Promise<Booking[]> {
  const legacy = await legacyBookings();
  if (!legacy) return items;
  const map = new Map(legacy.map(b => [b.id, b]));
  for (const b of items) map.set(b.id, b);
  return [...map.values()];
}

/** All bookings (or those whose slot is in [from, to)), ordered by slot. */
export async function getBookings(range: { from?: string; to?: string } = {}): Promise<Booking[]> {
  const items: Booking[] = [];
  let cursor: string | undefined;
  do {
    const page = await queryRecords<Booking>({ collection: "bookings", from: range.from, to: range.to, order: "asc", limit: 500, cursor });
    items.push(...page.items);
    cursor = page.next;
  } while (cursor);
  const all = await mergeLegacy(items);
  return all.filter(b => (!range.from || b.slot >= range.from) && (!range.to || b.slot < range.to)).sort((a, b) => a.slot.localeCompare(b.slot));
}
export async function getBooking(id: string): Promise<Booking | null> {
  if (!/^[\w-]{1,120}$/.test(id)) return null;
  return (await readJsonDoc<Booking | null>(itemKey(id), null)) ?? (await legacyBookings())?.find(b => b.id === id) ?? null;
}
const nextDay = (date: string) => { const d = new Date(date + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
const bookingsOn = (date: string) => getBookings({ from: date, to: nextDay(date) });

// ─── Claims: one key per 5 minutes a booking occupies (service + buffer) on its staff member's calendar ──
const CLAIM_SCOPE = "booking";
const BLOCK = 5;
export function claimKeysFor(b: Pick<Booking, "slot" | "duration" | "buffer" | "staff">, slotMinutes: number): string[] {
  const date = b.slot.slice(0, 10), start = minutes(b.slot.slice(11));
  const end = start + (b.duration ?? slotMinutes) + (b.buffer ?? 0);
  const keys: string[] = [];
  for (let m = Math.floor(start / BLOCK) * BLOCK; m < end; m += BLOCK) keys.push(`${b.staff ?? "main"}|${date}|${m}`);
  return keys;
}
const holdsTime = (b: Booking) => b.status === "confirmed" || b.status === "pending";

// ─── Availability ────────────────────────────────────────
type Cfg = BookingConfig;
function staffFor(cfg: Cfg, serviceId?: string): { id: string; name: string }[] {
  const staff = cfg.staff ?? [];
  if (!staff.length) return [{ id: "main", name: "" }];
  return staff.filter(s => !serviceId || !s.services?.length || s.services.includes(serviceId));
}
function available(cfg: Cfg, all: Booking[], date: string, serviceId?: string, staffId?: string): string[] {
  if (!validDate(date) || !cfg.enabled || cfg.blockedDates?.includes(date) || process.env.EDGEPRESS_STORAGE === "kv") return [];
  const service = cfg.services?.find(x=>x.id===serviceId);
  if (serviceId && !service) return [];
  const duration = service?.duration ?? cfg.slotMinutes;
  const buffer = cfg.bufferMinutes ?? 0;
  const day = cfg.days[String(new Date(date+"T00:00:00Z").getUTCDay())];
  if (!day) return [];
  const now = localNow(cfg.timeZone ?? "UTC");
  const end = minutes(day.end);
  const people = staffFor(cfg, serviceId).filter(s => !staffId || s.id === staffId);
  return slotGrid(cfg,new Date(date+"T00:00:00Z").getUTCDay()).filter(t=> {
    const m = minutes(t);
    // The service must finish by closing time; the trailing buffer may run past it. Skip wall times that do
    // not exist in the business time zone (the hour lost when clocks spring forward).
    if (`${date}T${t}` <= now || m+duration>end || !wallTimeExists(cfg.timeZone ?? "UTC", date, t)) return false;
    return people.some(p => !all.some(b => holdsTime(b) && (b.staff ?? "main") === p.id && b.slot.startsWith(date) && m < minutes(b.slot.slice(11))+(b.duration??cfg.slotMinutes)+(b.buffer??0) && m+duration+buffer > minutes(b.slot.slice(11))));
  });
}
export async function freeSlots(date: string, serviceId?: string, staffId?: string): Promise<string[]> {
  if (!validDate(date)) return [];
  return available(await getBookingConfig(), await bookingsOn(date), date, serviceId, staffId);
}
export async function bookingStaff(serviceId?: string): Promise<{ id: string; name: string }[]> {
  const cfg = await getBookingConfig();
  return (cfg.staff ?? []).length ? staffFor(cfg, serviceId) : [];
}

// ─── Create / change ─────────────────────────────────────
const PENDING_MINUTES = 40; // Stripe checkout sessions must stay open at least 30 minutes
export async function createBooking(input: { date: string; time: string; name: string; email: string; note?: string; serviceId?: string; staffId?: string; depositReady?: boolean }): Promise<Booking | {error:string}> {
  const cfg = await getBookingConfig();
  const name = String(input.name??"").trim().slice(0,80), email = String(input.email??"").trim().toLowerCase().slice(0,120);
  if (name.length<2 || !EMAIL_RE.test(email)) return {error:"Enter your name and a valid email"};
  if (!validDate(input.date) || !TIME_RE.test(input.time) || !cfg.enabled || process.env.EDGEPRESS_STORAGE === "kv") return {error:"Booking unavailable"};
  const service = cfg.services?.find(x=>x.id===input.serviceId);
  if (input.serviceId && !service) return { error: "Booking unavailable" };
  const deposit = service?.deposit && input.depositReady ? { amount: Math.round(service.deposit * 100), currency: cfg.depositCurrency ?? "usd" } : undefined;
  const sameDay = await bookingsOn(input.date);
  // "Anyone available": the person with the fewest bookings that day goes first, so work is shared.
  const load = (id: string) => sameDay.filter(b => holdsTime(b) && (b.staff ?? "main") === id).length;
  const candidates = staffFor(cfg, input.serviceId).filter(s => !input.staffId || input.staffId === "any" || s.id === input.staffId).sort((a, b) => load(a.id) - load(b.id));
  for (const person of candidates) {
    if (!available(cfg, sameDay, input.date, input.serviceId, person.id).includes(input.time)) continue;
    const booking: Booking = {
      id: randomUUID(), slot: `${input.date}T${input.time}`, name, email, note: String(input.note??"").slice(0,500),
      status: deposit ? "pending" : "confirmed", createdAt: new Date().toISOString(),
      duration: service?.duration ?? cfg.slotMinutes, buffer: cfg.bufferMinutes ?? 0, service: service?.name, timeZone: cfg.timeZone ?? "UTC", emailSent: [],
      ...(person.id !== "main" ? { staff: person.id, staffName: person.name } : {}),
      ...(deposit ? { deposit, expiresAt: new Date(Date.now() + PENDING_MINUTES * 60000).toISOString() } : {}),
    };
    // The claim is the authority: of two simultaneous requests for the same time, exactly one gets it.
    if (!(await claimKeys(CLAIM_SCOPE, claimKeysFor(booking, cfg.slotMinutes), booking.id))) continue;
    try {
      await writeJsonDoc(itemKey(booking.id), booking);
    } catch (e) {
      await releaseClaims(CLAIM_SCOPE, booking.id).catch(() => {});
      throw e;
    }
    return booking;
  }
  return { error: "That slot is not available" };
}

async function changeBooking(id: string, change: (b: Booking) => Booking | null): Promise<Booking | null> {
  if (!/^[\w-]{1,120}$/.test(id)) return null;
  if (!(await readJsonDoc<Booking | null>(itemKey(id), null))) {
    // Still only in a pre-3.4 aggregate: give it its own document first.
    const legacy = (await legacyBookings())?.find(b => b.id === id);
    if (!legacy) return null;
    await writeJsonDoc(itemKey(id), legacy);
  }
  return atomicUpdate<Booking | null, Booking | null>(itemKey(id), null, b => {
    if (!b) return { result: null };
    const next = change(b);
    return next ? { next, result: next } : { result: null };
  });
}
export async function updateBookingStatus(id:string,status:Booking["status"]): Promise<boolean> {
  if (process.env.EDGEPRESS_STORAGE === "kv") return false;
  const changed = await changeBooking(id, b => (b.status === "confirmed" || (b.status === "pending" && status === "cancelled")) ? { ...b, status } : null);
  if (changed && status === "cancelled") await releaseClaims(CLAIM_SCOPE, id);
  return !!changed;
}
export async function cancelBooking(id:string):Promise<boolean> { return updateBookingStatus(id,"cancelled"); }

/** Stripe reported the deposit as paid. Confirms a pending booking; if it already expired, takes the time
 *  again when still free. Returns false when the time is gone (the payment is then kept for a refund review). */
export async function confirmBookingDeposit(id: string, sessionId: string, amount: number): Promise<boolean> {
  const b = await getBooking(id);
  if (!b || !b.deposit || amount < b.deposit.amount) return false;
  if (b.status === "confirmed" && b.deposit.paid) return true;
  if (b.status === "cancelled") {
    const cfg = await getBookingConfig();
    if (!(await claimKeys(CLAIM_SCOPE, claimKeysFor(b, cfg.slotMinutes), b.id))) return false;
  } else if (b.status !== "pending") return false;
  return !!(await changeBooking(id, cur => ({ ...cur, status: "confirmed", expiresAt: undefined, deposit: { ...cur.deposit!, paid: true, sessionId } })));
}

/** Frees the time of pending bookings whose deposit was not paid in time (scheduler, every 15 minutes). */
export async function expirePendingBookings(): Promise<number> {
  const now = new Date().toISOString();
  let n = 0;
  const since = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
  for (const b of await getBookings({ from: since })) {
    if (b.status !== "pending" || !b.expiresAt || b.expiresAt > now) continue;
    if (await changeBooking(b.id, cur => cur.status === "pending" ? { ...cur, status: "cancelled" } : null)) { await releaseClaims(CLAIM_SCOPE, b.id); n++; }
  }
  return n;
}

/** Records a failed send with exponential backoff (15 min doubling, max 24 h); after 6 failures the event is
 *  marked "failed:<event>" and never retried, so a bad address cannot loop forever. */
export async function markBookingEmailFailure(id: string, event: string): Promise<void> {
  await changeBooking(id, b => {
    const f = b.emailFailures?.[event] ?? { count: 0, next: 0 };
    const count = f.count + 1;
    if (count >= 6) return { ...b, emailSent: [...new Set([...(b.emailSent ?? []), `failed:${event}`])] };
    return { ...b, emailFailures: { ...(b.emailFailures ?? {}), [event]: { count, next: Date.now() + Math.min(24 * 3600000, 15 * 60000 * 2 ** (count - 1)) } } };
  });
}
export async function markBookingEmail(id:string,event:string):Promise<void> {
  await changeBooking(id, b => ({ ...b, emailSent: [...new Set([...(b.emailSent ?? []), event])] }));
}

// ─── 3.4 migration: aggregate → one document per booking, with claims ──
export async function migrateBookings(budget = 200): Promise<{ moved: number; done: boolean }> {
  const legacy = await legacyBookings();
  if (!legacy) return { moved: 0, done: true };
  const cfg = await getBookingConfig();
  const valid = legacy.filter(b => /^[\w-]{1,120}$/.test(b.id));
  const keys = valid.map(b => itemKey(b.id));
  const existing = await readJsonDocs<Booking>(keys);
  const missing = valid.filter((_, n) => existing.get(keys[n]) === undefined);
  const batch = missing.slice(0, budget);
  // Past and cancelled bookings need no claim. The aggregate was already conflict-free, so the claims are
  // recorded in one step without checking (a booking made meanwhile keeps its own claim).
  await claimRows(CLAIM_SCOPE, batch.filter(holdsTime).flatMap(b => claimKeysFor(b, cfg.slotMinutes).map(key => ({ key, owner: b.id }))));
  if (batch.length) await restoreJsonDocs(batch.map(b => [itemKey(b.id), b] as const));
  if (batch.length < missing.length) return { moved: batch.length, done: false };
  const after = await readJsonDocs<Booking>(keys);
  if (keys.some(k => after.get(k) === undefined)) return { moved: batch.length, done: false };
  await writeJsonDoc("bookings-all.pre34.json", legacy);
  const old = await readJsonDocs<unknown>(LEGACY_KEYS);
  for (const key of LEGACY_KEYS) if (old.get(key)) await writeJsonDoc(key.replace(/\.json$/, ".pre34.json"), old.get(key));
  await deleteJsonDocs([...LEGACY_KEYS.filter(k => old.get(k)), ...(await listJsonDocs(ITEM_PREFIX))]);
  return { moved: batch.length, done: true };
}

/** Claims live outside the documents (database table): after a restore, take the time of every upcoming
 *  booking again so restored bookings cannot be double-booked. One query on D1. */
export async function rebuildBookingClaims(): Promise<number> {
  const cfg = await getBookingConfig();
  const since = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const upcoming = (await getBookings({ from: since })).filter(holdsTime);
  await claimRows(CLAIM_SCOPE, upcoming.flatMap(b => claimKeysFor(b, cfg.slotMinutes).map(key => ({ key, owner: b.id }))));
  return upcoming.length;
}
