import { beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

beforeAll(() => {
  process.env.EDGEPRESS_STORAGE = "fs";
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "ep-booking38-"));
  process.env.ADMIN_SECRET = "booking-38-test-secret-not-for-production-123456";
  process.env.SITE_URL = "https://clinic.example";
});

import {
  bookingCalendar, bookingIcs, bookingToken, businessToday, cancelByCustomer, createBooking, DEFAULT_BOOKING_CONFIG, freeSlots, getBooking,
  isValidBookingToken, rescheduleByCustomer, saveBookingConfig, type Booking,
} from "@/lib/booking-store";
import { bookingMessage, formatSlot } from "@/lib/booking-mail";

const allDays = (h: object) => Object.fromEntries(["0", "1", "2", "3", "4", "5", "6"].map((k) => [k, h]));
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

describe("business date (3.8)", () => {
  it("counts today where the business is, not in UTC", () => {
    // 00:05 UTC on 2 December is still 1 December (19:05) in Toronto.
    const instant = Date.parse("2026-12-02T00:05:00Z");
    expect(businessToday({ timeZone: "America/Toronto" }, instant)).toBe("2026-12-01");
    expect(businessToday({ timeZone: "UTC" }, instant)).toBe("2026-12-02");
  });

  it("lists the next days with their open state from the settings alone", () => {
    const cfg = { ...DEFAULT_BOOKING_CONFIG, enabled: true, timeZone: "America/Toronto", maxAdvanceDays: 3, blockedDates: ["2026-12-02"] };
    const cal = bookingCalendar(cfg, 10, Date.parse("2026-12-02T00:05:00Z"));
    expect(cal.today).toBe("2026-12-01");
    // Today plus 3 days ahead; 2 Dec is blocked, 6 Dec (Sunday) is past the window.
    expect(cal.days).toEqual([
      { date: "2026-12-01", open: true }, { date: "2026-12-02", open: false }, { date: "2026-12-03", open: true }, { date: "2026-12-04", open: true },
    ]);
  });
});

describe("breaks, notice and window (3.8)", () => {
  it("keeps appointments out of a break and honours notice and the booking window", async () => {
    await saveBookingConfig({ enabled: true, slotMinutes: 60, timeZone: "UTC", days: allDays({ start: "09:00", end: "17:00", breaks: [{ start: "12:00", end: "13:00" }] }) as never, maxAdvanceDays: 30, minNoticeMinutes: 0 });
    const day = inDays(5);
    const slots = await freeSlots(day);
    expect(slots).toContain("11:00");
    expect(slots).not.toContain("12:00");
    expect(slots).toContain("13:00");
    expect(await freeSlots(inDays(40))).toEqual([]); // beyond 30 days
    await saveBookingConfig({ minNoticeMinutes: 7 * 24 * 60 });
    expect(await freeSlots(day)).toEqual([]); // inside the 7-day notice
    await saveBookingConfig({ minNoticeMinutes: 0 });
  });

  it("rejects breaks outside the opening hours", async () => {
    const cfg = await saveBookingConfig({ days: allDays({ start: "09:00", end: "17:00", breaks: [{ start: "08:00", end: "09:30" }, { start: "15:00", end: "14:00" }] }) as never });
    expect(cfg.days["1"]).toEqual({ start: "09:00", end: "17:00" });
  });
});

describe("customer self-service (3.8)", () => {
  let booking: Booking;
  it("signs a private link per appointment", async () => {
    const r = await createBooking({ date: inDays(6), time: "10:00", name: "Sara", email: "sara@example.com", locale: "fa" });
    expect("error" in r).toBe(false);
    booking = r as Booking;
    expect(booking.locale).toBe("fa");
    const t = bookingToken(booking.id);
    expect(isValidBookingToken(booking.id, t)).toBe(true);
    expect(isValidBookingToken(booking.id, t.replace(/.$/, (c) => (c === "0" ? "1" : "0")))).toBe(false);
    expect(isValidBookingToken("other-id", t)).toBe(false);
  });

  it("moves an appointment: the new time is taken before the old one is released", async () => {
    const t = bookingToken(booking.id);
    expect(await rescheduleByCustomer(booking.id, "bad", inDays(6), "14:00")).toHaveProperty("error");
    const r = await rescheduleByCustomer(booking.id, t, inDays(6), "14:00");
    expect("error" in r).toBe(false);
    const moved = (r as { booking: Booking }).booking;
    expect(moved.slot).toBe(`${inDays(6)}T14:00`);
    expect((await getBooking(booking.id))?.status).toBe("cancelled");
    expect(await freeSlots(inDays(6))).toContain("10:00"); // released
    expect(await freeSlots(inDays(6))).not.toContain("14:00");
    booking = moved;
  });

  it("cancels once and frees the time", async () => {
    const t = bookingToken(booking.id);
    expect(await cancelByCustomer(booking.id, t)).toHaveProperty("ok", true);
    expect(await cancelByCustomer(booking.id, t)).toHaveProperty("error");
    expect(await freeSlots(inDays(6))).toContain("14:00");
  });
});

describe("calendar file and email text (3.8)", () => {
  const b: Booking = { id: "abc-123", slot: "2026-12-01T19:30", name: "Sara", email: "s@x.co", status: "confirmed", createdAt: "2026-11-30T12:00:00.000Z", duration: 45, timeZone: "America/Toronto", service: "Cleaning, deep", locale: "fa" };
  it("writes the appointment in UTC", () => {
    const ics = bookingIcs(b, { siteName: "Maple Dental" });
    expect(ics).toContain("DTSTART:20261202T003000Z"); // 19:30 in Toronto (EST, UTC-5)
    expect(ics).toContain("DTEND:20261202T011500Z");
    expect(ics).toContain("SUMMARY:Cleaning\\, deep · Maple Dental");
    expect(ics.split("\r\n")[0]).toBe("BEGIN:VCALENDAR");
  });

  it("writes the email in the customer's language with the private link", () => {
    const m = bookingMessage(b, "confirmation", "Maple Dental");
    expect(m.subject).toBe("نوبت شما ثبت شد · Maple Dental");
    expect(m.text).toContain("سلام Sara,");
    expect(m.text).toContain(`https://clinic.example/fa/booking/abc-123?t=${bookingToken("abc-123")}`);
    expect(m.ics).toContain("BEGIN:VEVENT");
    expect(bookingMessage({ ...b, locale: "en" }, "cancelled", "Maple Dental").ics).toBeUndefined();
    expect(formatSlot(b, "fa")).toMatch(/۱۴۰۵/); // Persian calendar year
    expect(formatSlot(b, "en")).toContain("December 1, 2026");
  });
});
