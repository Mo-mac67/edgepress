import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

beforeAll(() => {
  process.env.EDGEPRESS_STORAGE = "fs";
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "ep-business40-"));
  process.env.ADMIN_SECRET = "business-40-test-secret-not-for-production-1234";
  process.env.SITE_URL = "https://salon.example";
});

import { bookingToken, createBooking, getBooking, reviewToken, isValidReviewToken, saveBookingConfig, getBookingConfig, updateBookingStatus, type Booking } from "@/lib/booking-store";
import { addReview, deleteReview, getApprovedReviews, getReviews, reviewInvite, reviewSummary, setReviewStatus, shortName } from "@/lib/reviews-store";
import { bookingMessage, smsMessage } from "@/lib/booking-mail";
import { getIntegrations, googleReviewUrl, publicIntegrations, saveIntegrations } from "@/lib/integrations";
import { normalizePhone, sendSms, smsReady } from "@/lib/sms";
import { googlePlace } from "@/lib/google-places";

const allDays = (h: object) => Object.fromEntries(["0", "1", "2", "3", "4", "5", "6"].map((k) => [k, h]));
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const SID = `AC${"a1".repeat(16)}`;
const TOKEN = "f0".repeat(16);

let slot = 9;
async function completedBooking(name = "Sara Kamali", locale = "en"): Promise<Booking> {
  const b = await createBooking({ date: inDays(3), time: `${String(slot++).padStart(2, "0")}:00`, name, email: "sara@example.com", locale });
  if ("error" in b) throw new Error(b.error);
  expect(await updateBookingStatus(b.id, "completed")).toBe(true);
  return (await getBooking(b.id))!;
}

afterEach(() => vi.unstubAllGlobals());

describe("reviews from completed visits (4.0)", () => {
  beforeAll(async () => {
    await saveBookingConfig({ enabled: true, slotMinutes: 60, timeZone: "UTC", days: allDays({ start: "08:00", end: "20:00" }) as never, maxAdvanceDays: 30, minNoticeMinutes: 0, askReview: true });
  });

  it("keeps the review key apart from the manage key", async () => {
    const b = await completedBooking();
    expect(isValidReviewToken(b.id, reviewToken(b.id))).toBe(true);
    expect(isValidReviewToken(b.id, bookingToken(b.id))).toBe(false);
    expect(isValidReviewToken(b.id, "0".repeat(40))).toBe(false);
    expect(isValidReviewToken("../x", reviewToken(b.id))).toBe(false);
    expect((await getBookingConfig()).askReview).toBe(true);
  });

  it("shows a short name by default", () => {
    expect(shortName("Sara Kamali")).toBe("Sara K.");
    expect(shortName("  Mo  ")).toBe("Mo");
    expect(shortName("Jean de la fontaine")).toBe("Jean F.");
  });

  it("accepts one review per completed visit, with consent, and only through its link", async () => {
    const b = await completedBooking();
    const t = reviewToken(b.id);
    const invite = await reviewInvite(b.id, t);
    expect(invite).toMatchObject({ ok: true, name: "Sara K.", reviewed: false, visit: b.slot.slice(0, 10) });
    expect(await reviewInvite(b.id, bookingToken(b.id))).toEqual({ error: "invalid" });

    const base = { bookingId: b.id, token: t, name: "Sara K.", rating: 5, text: "Lovely visit, thank you!", consent: true, locale: "en" };
    expect(await addReview({ ...base, rating: 0 })).toMatchObject({ status: 422 });
    expect(await addReview({ ...base, rating: 4.5 })).toMatchObject({ status: 422 });
    expect(await addReview({ ...base, text: " a " })).toMatchObject({ status: 422 });
    expect(await addReview({ ...base, name: "   " })).toMatchObject({ status: 422 });
    expect(await addReview({ ...base, consent: "yes" })).toMatchObject({ status: 422 });
    expect(await addReview({ ...base, token: bookingToken(b.id) })).toMatchObject({ status: 403 });

    const r = await addReview(base);
    expect(r).toMatchObject({ status: "pending", rating: 5, bookingId: b.id, visit: b.slot.slice(0, 10) });
    expect(await addReview(base)).toMatchObject({ status: 409 });
    expect(await reviewInvite(b.id, t)).toMatchObject({ ok: true, reviewed: true });
  });

  it("keeps one review per visit even across server instances (4.1: decided by the database)", async () => {
    const b = await completedBooking();
    const { atomicUpdate } = await import("@/lib/storage");
    const { createHash } = await import("node:crypto");
    // Another instance took this visit's review slot a moment ago (its review is not in the list yet).
    await atomicUpdate(`review-claim-${createHash("sha256").update(b.id).digest("hex").slice(0, 32)}.json`, null, () => ({ next: { review: "other-instance" }, result: null }));
    const base = { bookingId: b.id, token: reviewToken(b.id), name: "Sara K.", rating: 5, text: "Second try at once", consent: true };
    expect(await addReview(base)).toMatchObject({ status: 409 });
    // A review the owner deletes frees the visit again.
    const c = await completedBooking();
    const first = await addReview({ ...base, bookingId: c.id, token: reviewToken(c.id) });
    if ("error" in first) throw new Error(first.error);
    expect(await deleteReview(first.id)).toBe(true);
    expect(await addReview({ ...base, bookingId: c.id, token: reviewToken(c.id) })).toMatchObject({ status: "pending" });
  });

  it("refuses a visit that is not completed", async () => {
    const b = await createBooking({ date: inDays(4), time: "10:00", name: "Ali", email: "ali@example.com" });
    if ("error" in b) throw new Error(b.error);
    expect(await reviewInvite(b.id, reviewToken(b.id))).toEqual({ error: "invalid" });
    expect(await addReview({ bookingId: b.id, token: reviewToken(b.id), name: "Ali", rating: 5, text: "Great place", consent: true })).toMatchObject({ status: 403 });
  });

  it("only shows approved reviews, filtered by rating, and the average of approved ones", async () => {
    const a = await completedBooking("Nima Rahimi", "fa");
    const c = await completedBooking("Lea Martin", "fr");
    const ra = await addReview({ bookingId: a.id, token: reviewToken(a.id), name: "نیما ر.", rating: 3, text: "خوب بود", consent: true, locale: "fa" });
    const rc = await addReview({ bookingId: c.id, token: reviewToken(c.id), name: "Léa M.", rating: 4, text: "Très bien", consent: true, locale: "fr" });
    if ("error" in ra || "error" in rc) throw new Error("review refused");
    expect((await getApprovedReviews()).length).toBe(0);
    expect(await setReviewStatus(ra.id, "approved")).toBe(true);
    expect(await setReviewStatus(rc.id, "approved")).toBe(true);
    expect(await setReviewStatus("missing-id", "approved")).toBe(false);
    expect((await getApprovedReviews()).map((r) => r.id).sort()).toEqual([ra.id, rc.id].sort());
    expect((await getApprovedReviews({ minRating: 4 })).map((r) => r.id)).toEqual([rc.id]);
    expect((await getApprovedReviews({ limit: 1 })).length).toBe(1);
    expect(await reviewSummary()).toEqual({ count: 2, average: 3.5 });
    expect(await setReviewStatus(ra.id, "hidden")).toBe(true);
    expect((await getApprovedReviews()).map((r) => r.id)).toEqual([rc.id]);
    expect(await deleteReview(ra.id)).toBe(true);
    expect((await getReviews()).some((r) => r.id === ra.id)).toBe(false);
  });

  it("puts the review link and Google's link in the thank-you email, in the customer's language", async () => {
    const b = await completedBooking("Sara Kamali", "fa");
    const links = { review: `https://salon.example/fa/review/${b.id}?t=${reviewToken(b.id)}`, google: googleReviewUrl("ChIJN1t_tDeuEmsRUsoyG83frY4") };
    const fa = bookingMessage(b, "thanks", "Salon", links);
    expect(fa.text).toContain(links.review);
    expect(fa.text).toContain("search.google.com/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4");
    expect(fa.text).toMatch(/[؀-ۿ]/);
    expect(fa.ics).toBeUndefined();
    const plain = bookingMessage({ ...b, locale: "en" }, "thanks", "Salon");
    expect(plain.text).not.toContain("/review/");
    // Links are only for the thank-you email.
    expect(bookingMessage({ ...b, locale: "en" }, "reminder", "Salon", links).text).not.toContain("/review/");
  });
});

describe("text messages (4.0)", () => {
  it("normalizes phone numbers to international format", () => {
    expect(normalizePhone("+1 (416) 555-0123")).toBe("+14165550123");
    expect(normalizePhone("0098 912 345 6789")).toBe("+989123456789");
    expect(normalizePhone("416-555-0123")).toBe("");
    expect(normalizePhone("+0123456789")).toBe("");
    expect(normalizePhone(undefined)).toBe("");
  });

  it("writes a short message with the manage link and how to stop", () => {
    const b = { id: "b-1", slot: "2026-12-10T15:00", timeZone: "UTC", name: "Sara", email: "s@example.com", status: "confirmed", createdAt: "", locale: "en" } as unknown as Booking;
    const en = smsMessage(b, "confirmation", "Salon");
    expect(en).toMatch(/^Salon: your appointment is confirmed for /);
    expect(en).toContain(`/en/booking/b-1?t=${bookingToken("b-1")}`);
    expect(en).toContain("Reply STOP");
    const fa = smsMessage({ ...b, locale: "fa" }, "reminder", "سالن");
    expect(fa).toContain("یادآوری");
    expect(fa).toContain("STOP");
  });

  it("validates and hides the keys", async () => {
    await expect(saveIntegrations({ google: { placeId: "not a place" } })).rejects.toThrow(/Place ID/);
    await expect(saveIntegrations({ google: { apiKey: "sk-123" } })).rejects.toThrow(/API key/);
    await expect(saveIntegrations({ twilio: { sid: "AC123", token: TOKEN, from: "+14165550123" } })).rejects.toThrow(/SID/);
    await expect(saveIntegrations({ twilio: { sid: SID, token: "short", from: "+14165550123" } })).rejects.toThrow(/Token/);
    await expect(saveIntegrations({ twilio: { sid: SID, token: TOKEN, from: "4165550123" } })).rejects.toThrow(/international/);
    expect(await smsReady()).toBe(false);
    await saveIntegrations({ twilio: { sid: SID, token: TOKEN, from: "+1 416 555 0123" } });
    expect(await smsReady()).toBe(true);
    // Changing only the sender keeps the saved token.
    await saveIntegrations({ twilio: { sid: SID, from: `MG${"0b".repeat(16)}` } });
    const saved = await getIntegrations();
    expect(saved.twilio).toEqual({ sid: SID, token: TOKEN, from: `MG${"0b".repeat(16)}` });
    const pub = JSON.stringify(publicIntegrations(saved));
    expect(pub).not.toContain(TOKEN);
    expect(pub).not.toContain(SID);
    expect(publicIntegrations(saved).twilio).toMatchObject({ connected: true });
    await saveIntegrations({ twilio: { sid: SID, token: TOKEN, from: "+14165550123" } });
  });

  it("sends through Twilio and remembers a number that replied STOP", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const to = new URLSearchParams(String(init.body)).get("To");
      if (to === "+14165550199") return new Response(JSON.stringify({ code: 21610, message: "Attempt to send to unsubscribed recipient" }), { status: 400 });
      return new Response(JSON.stringify({ sid: "SM123" }), { status: 201 });
    }));
    expect(await sendSms("+1 416 555 0100", "Hello")).toEqual({ ok: true, sid: "SM123" });
    expect(calls[0].url).toBe(`https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`);
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe(`Basic ${btoa(`${SID}:${TOKEN}`)}`);
    const form = new URLSearchParams(String(calls[0].init.body));
    expect(form.get("From")).toBe("+14165550123");
    expect(form.get("Body")).toBe("Hello");

    expect(await sendSms("+14165550199", "Hello")).toMatchObject({ ok: false, optedOut: true });
    const before = calls.length;
    // Never sent to again (no request at all).
    expect(await sendSms("+14165550199", "Hello again")).toMatchObject({ ok: false, optedOut: true });
    expect(calls.length).toBe(before);
    expect(await sendSms("12345", "Hello")).toMatchObject({ ok: false });
  });

  it("stores the phone and the opt-in with the booking", async () => {
    await saveBookingConfig({ ...(await getBookingConfig()), sms: true });
    const b = await createBooking({ date: inDays(5), time: "11:00", name: "Sam", email: "sam@example.com", phone: "+14165550111", sms: true });
    if ("error" in b) throw new Error(b.error);
    expect(b).toMatchObject({ phone: "+14165550111", sms: true });
    expect((await getBookingConfig()).sms).toBe(true);
  });
});

describe("Google Business (4.0)", () => {
  const PLACE = "ChIJN1t_tDeuEmsRUsoyG83frY4";
  const KEY = `AIza${"x".repeat(35)}`;

  it("gives only the review link without an API key", async () => {
    await saveIntegrations({ google: { placeId: PLACE, apiKey: "" } });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const p = await googlePlace();
    expect(p).toMatchObject({ placeId: PLACE, reviewUrl: googleReviewUrl(PLACE), reviews: [] });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(publicIntegrations(await getIntegrations()).google).toEqual({ placeId: PLACE, hasApiKey: false });
  });

  it("asks Google once a day and credits the authors", async () => {
    await saveIntegrations({ google: { apiKey: KEY } });
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      expect((init.headers as Record<string, string>)["X-Goog-Api-Key"]).toBe(KEY);
      return new Response(JSON.stringify({
        displayName: { text: "Salon" }, rating: 4.8, userRatingCount: 120, googleMapsUri: "https://maps.google.com/?cid=1",
        reviews: [{ rating: 5, relativePublishTimeDescription: "a week ago", text: { text: "Great" }, authorAttribution: { displayName: "Ana", uri: "https://www.google.com/maps/contrib/1" } }, { rating: 4, text: { text: "" } }],
      }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const p = await googlePlace();
    expect(p).toMatchObject({ name: "Salon", rating: 4.8, count: 120, reviews: [{ author: "Ana", rating: 5, text: "Great", authorUri: "https://www.google.com/maps/contrib/1" }] });
    expect(p!.reviews.length).toBe(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe(`https://places.googleapis.com/v1/places/${PLACE}`);
    await googlePlace();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(publicIntegrations(await getIntegrations()))).not.toContain(KEY);
  });

  it("keeps the last answer when Google fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    // The cache is still fresh, so nothing is asked; a different Place ID drops it.
    expect((await googlePlace())?.rating).toBe(4.8);
    await saveIntegrations({ google: { placeId: "ChIJother_place_id_123" } });
    const p = await googlePlace();
    expect(p).toMatchObject({ placeId: "ChIJother_place_id_123", reviews: [] });
    expect(p?.rating).toBeUndefined();
  });
});
