import { beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

beforeAll(() => {
  process.env.EDGEPRESS_STORAGE = "fs";
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "ep-booking2-"));
});

import { cancelBooking, claimKeysFor, confirmBookingDeposit, createBooking, expirePendingBookings, freeSlots, getBooking, getBookings, migrateBookings, saveBookingConfig, type Booking } from "@/lib/booking-store";
import { readJsonDoc, writeJsonDoc } from "@/lib/storage";
import { depositBookingId, depositProduct } from "@/lib/booking-deposit";

const monday = (() => { const d = new Date(Date.now() + 9 * 86_400_000); d.setDate(d.getDate() + ((8 - d.getDay()) % 7)); return d.toISOString().slice(0, 10); })();
const who = (n: string) => ({ name: `Guest ${n}`, email: `${n}@example.com` });

describe("booking v2", () => {
  it("claims every 5 minutes the service and buffer occupy", () => {
    expect(claimKeysFor({ slot: "2030-01-07T09:00", duration: 30, buffer: 10 }, 30)).toHaveLength(8);
    expect(claimKeysFor({ slot: "2030-01-07T09:00", duration: 32, buffer: 0, staff: "s1" }, 30)[0]).toBe("s1|2030-01-07|540");
  });

  it("never double-books, even for simultaneous requests", async () => {
    await saveBookingConfig({ enabled: true, slotMinutes: 30, timeZone: "UTC" });
    const results = await Promise.all(["a", "b", "c", "d"].map(n => createBooking({ date: monday, time: "10:00", ...who(n) })));
    expect(results.filter(r => !("error" in r))).toHaveLength(1);
    expect(await freeSlots(monday)).not.toContain("10:00");
  });

  it("gives the next free staff member, and frees the time on cancel", async () => {
    await saveBookingConfig({ enabled: true, staff: [{ id: "ana", name: "Ana" }, { id: "bo", name: "Bo" }] });
    const first = await createBooking({ date: monday, time: "11:00", ...who("x") }) as Booking;
    const second = await createBooking({ date: monday, time: "11:00", ...who("y") }) as Booking;
    expect([first.staff, second.staff].sort()).toEqual(["ana", "bo"]);
    expect("error" in await createBooking({ date: monday, time: "11:00", ...who("z") })).toBe(true);
    expect(await freeSlots(monday)).not.toContain("11:00");
    expect(await cancelBooking(first.id)).toBe(true);
    expect(await freeSlots(monday, undefined, first.staff)).toContain("11:00");
    const again = await createBooking({ date: monday, time: "11:00", staffId: first.staff, ...who("w") }) as Booking;
    expect(again.staff).toBe(first.staff);
  });

  it("holds the time while a deposit is paid, then confirms or expires", async () => {
    await saveBookingConfig({ enabled: true, staff: [], services: [{ id: "cut", name: "Cut", duration: 30, price: 40, deposit: 10 }], depositCurrency: "eur" });
    const b = await createBooking({ date: monday, time: "14:00", serviceId: "cut", depositReady: true, ...who("p") }) as Booking;
    expect(b.status).toBe("pending");
    expect(b.deposit).toEqual({ amount: 1000, currency: "eur" });
    expect(await freeSlots(monday, "cut")).not.toContain("14:00");
    const product = depositProduct(b);
    expect(depositBookingId({ metadata: { edgepress_booking: b.id } }, product)).toBe(b.id);
    expect(depositBookingId({ metadata: { edgepress_booking: b.id } }, "Deposit · Cut · #deadbeef")).toBeNull();
    expect(await confirmBookingDeposit(b.id, "cs_test", 500)).toBe(false); // underpaid
    expect(await confirmBookingDeposit(b.id, "cs_test", 1000)).toBe(true);
    expect((await getBooking(b.id))?.status).toBe("confirmed");

    const late = await createBooking({ date: monday, time: "15:00", serviceId: "cut", depositReady: true, ...who("q") }) as Booking;
    await writeJsonDoc(`bkg.${late.id}.json`, { ...late, expiresAt: new Date(Date.now() - 1000).toISOString() });
    expect(await expirePendingBookings()).toBe(1);
    expect((await getBooking(late.id))?.status).toBe("cancelled");
    expect(await freeSlots(monday, "cut")).toContain("15:00");
  });

  it("migrates the pre-3.4 aggregate into one document per booking", async () => {
    const old: Booking = { id: "legacy-1", slot: `${monday}T16:00`, ...who("old"), status: "confirmed", createdAt: "2029-01-01T00:00:00Z", duration: 30, buffer: 0 };
    await writeJsonDoc("bookings-v23.json", [old]);
    expect((await getBookings()).some(b => b.id === "legacy-1")).toBe(true);
    expect(await migrateBookings()).toEqual({ moved: 1, done: true });
    expect(await readJsonDoc("bookings-v23.json", null)).toBeNull();
    expect(await readJsonDoc("bookings-v23.pre34.json", null)).not.toBeNull();
    expect((await getBooking("legacy-1"))?.name).toBe("Guest old");
    expect("error" in await createBooking({ date: monday, time: "16:00", ...who("new") })).toBe(true);
  });
});
