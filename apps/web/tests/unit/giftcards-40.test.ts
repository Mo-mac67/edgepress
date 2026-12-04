import { beforeAll, describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

beforeAll(() => {
  process.env.EDGEPRESS_STORAGE = "fs";
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "ep-gift40-"));
  process.env.ADMIN_SECRET = "gift-40-test-secret-not-for-production-123456789";
  process.env.STRIPE_SECRET_KEY = "sk_test_gift40";
  process.env.STRIPE_WEBHOOK_SECRET = WH;
});
const WH = "whsec_gift40_test";

// No email provider in tests: the webhook's email step returns at once.
import {
  formatMoney, getGiftCard, giftCardBalance, giftCardForSession, giftFromSession, giftProduct, issueGiftCard, issueGiftCardForSession,
  listGiftCards, newGiftCode, normalizeGiftCode, redeemGiftCard, refundGiftCard, voidGiftCard, type GiftCard,
} from "@/lib/giftcards";
import { giftAmounts } from "@/lib/giftcard-block";
import { giftCardMessages } from "@/lib/giftcard-mail";
import { checkoutMarker } from "@/lib/payments";
import { createBooking, saveBookingConfig, getBooking } from "@/lib/booking-store";
import { POST as webhook } from "@/app/api/pay/webhook/route";

describe("gift card codes (4.0)", () => {
  it("are 16 unambiguous characters in groups of four", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const c = newGiftCode();
      expect(c).toMatch(/^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){3}$/);
      seen.add(c);
    }
    expect(seen.size).toBe(200);
  });

  it("are read however they are typed", () => {
    expect(normalizeGiftCode(" k7qm 3xrt-9pwd hb4n ")).toBe("K7QM-3XRT-9PWD-HB4N");
    expect(normalizeGiftCode("K7QM3XRT9PWDHB4N")).toBe("K7QM-3XRT-9PWD-HB4N");
    expect(normalizeGiftCode("K7QM-3XRT-9PWD-HB4")).toBe("");
    expect(normalizeGiftCode("O7QM-3XRT-9PWD-HB4N")).toBe(""); // O is never used
    expect(normalizeGiftCode(undefined)).toBe("");
  });

  it("reads the amounts a block offers", () => {
    expect(giftAmounts({ amounts: "25, 50, 100" }).fixed).toEqual([2500, 5000, 10000]);
    expect(giftAmounts({ amounts: "100 50 50 2 2000 49.99" }).fixed).toEqual([4999, 5000, 10000]);
    expect(giftAmounts({ amounts: "۲۵، ۵۰" }).fixed).toEqual([2500, 5000]);
    expect(giftAmounts({ min: "1", max: "5000" })).toMatchObject({ min: 1000, max: 50000 });
    expect(giftAmounts({ min: "20", max: "10" })).toMatchObject({ min: 2000, max: 2000 });
  });
});

describe("issuing and spending (4.0)", () => {
  let card: GiftCard;
  beforeAll(async () => { card = await issueGiftCard({ amount: 10000, currency: "cad", toName: "Sara", toEmail: "sara@example.com", note: "Cash" }); });

  it("refuses amounts, currencies and emails that cannot be right", async () => {
    await expect(issueGiftCard({ amount: 100, currency: "cad" })).rejects.toThrow(/between/);
    await expect(issueGiftCard({ amount: 5000, currency: "irr" })).rejects.toThrow(/currency/);
    await expect(issueGiftCard({ amount: 5000, currency: "usd", toEmail: "nope" })).rejects.toThrow(/email/);
  });

  it("finds a card by its code and tells a visitor only the balance", async () => {
    expect(card).toMatchObject({ balance: 10000, amount: 10000, status: "active", source: "admin", toName: "Sara" });
    expect((await getGiftCard(card.code.toLowerCase().replace(/-/g, " ")))?.id).toBe(card.id);
    expect(await giftCardBalance(card.code)).toEqual({ balance: 10000, currency: "cad", active: true });
    expect(await giftCardBalance("AAAA-BBBB-CCCC-DDDD")).toBeNull();
  });

  it("never spends more than is left, even at the same instant", async () => {
    const results = await Promise.all([1, 2, 3].map(() => redeemGiftCard(card.id, 4000, { note: "Haircut" })));
    expect(results.filter((r) => r.ok).length).toBe(2);
    expect((await getGiftCard(card.code))?.balance).toBe(2000);
    expect(await redeemGiftCard(card.id, 2500)).toMatchObject({ ok: false });
    expect(await redeemGiftCard(card.id, 0)).toMatchObject({ ok: false });
    expect(await redeemGiftCard(card.id, -5)).toMatchObject({ ok: false });
  });

  it("adds back no more than was spent, and a void card cannot be used", async () => {
    expect(await refundGiftCard(card.id, 9000)).toMatchObject({ ok: false });
    expect(await refundGiftCard(card.id, 4000)).toMatchObject({ ok: true, card: { balance: 6000 } });
    expect(await voidGiftCard(card.id, "Lost")).toMatchObject({ ok: true, card: { status: "void" } });
    expect(await redeemGiftCard(card.id, 100)).toMatchObject({ ok: false });
    expect(await giftCardBalance(card.code)).toMatchObject({ active: false });
    const h = (await getGiftCard(card.code))!.history.map((e) => e.kind);
    expect(h).toEqual(["issue", "redeem", "redeem", "refund", "void"]);
  });

  it("writes the email in the card's language, with a receipt for a different buyer", () => {
    const base = { id: "x", code: "K7QM-3XRT-9PWD-HB4N", amount: 5000, balance: 5000, currency: "cad", status: "active", source: "stripe", locale: "fa", createdAt: "", history: [] } as GiftCard;
    const two = giftCardMessages({ ...base, toEmail: "to@example.com", toName: "Nima", fromName: "Sara", buyerEmail: "sara@example.com", message: "تولدت مبارک" }, "سالن");
    expect(two.map((m) => m.to)).toEqual(["to@example.com", "sara@example.com"]);
    expect(two[0].text).toContain("K7QM-3XRT-9PWD-HB4N");
    expect(two[0].text).toContain("تولدت مبارک");
    expect(two[0].subject).toMatch(/Sara/);
    expect(two[1].text).toContain("K7QM-3XRT-9PWD-HB4N");
    const one = giftCardMessages({ ...base, locale: "en", buyerEmail: "me@example.com" }, "Salon");
    expect(one).toHaveLength(1);
    expect(one[0].subject).toBe("Your gift card · Salon");
    expect(formatMoney(5000, "cad", "en")).toBe("$50");
    expect(formatMoney(1250, "usd", "fr")).toMatch(/12,50/);
  });
});

describe("bought online (4.0)", () => {
  const sign = (payload: string) => { const t = Math.floor(Date.now() / 1000); return `t=${t},v1=${createHmac("sha256", WH).update(`${t}.${payload}`).digest("hex")}`; };
  const session = (id: string, amount: number, extra: Record<string, unknown> = {}) => {
    const product = giftProduct(amount, "usd");
    return {
      id, object: "checkout.session", mode: "payment", payment_status: "paid", amount_total: amount, currency: "usd", livemode: false,
      customer_details: { email: "buyer@example.com" },
      metadata: { product, edgepress_checkout: checkoutMarker({ product, amount, currency: "usd" }), edgepress_giftcard: "1", gift_locale: "fr", gift_to_name: "Léa", gift_to_email: "lea@example.com", gift_from: "Max", gift_message: "Bonne fête", ...extra },
    };
  };
  const send = (obj: unknown) => {
    const payload = JSON.stringify({ type: "checkout.session.completed", data: { object: obj } });
    return webhook(new Request("https://salon.example/api/pay/webhook", { method: "POST", headers: { "stripe-signature": sign(payload) }, body: payload }));
  };

  it("becomes one card, however often Stripe reports the payment", async () => {
    const s = session("cs_test_gift_one", 5000);
    expect((await send(s)).status).toBe(200);
    expect((await send(s)).status).toBe(200);
    const card = await giftCardForSession("cs_test_gift_one");
    expect(card).toMatchObject({ amount: 5000, balance: 5000, currency: "usd", source: "stripe", test: true, toName: "Léa", toEmail: "lea@example.com", fromName: "Max", buyerEmail: "buyer@example.com", locale: "fr", message: "Bonne fête" });
    expect((await listGiftCards()).filter((c) => c.sessionId === "cs_test_gift_one")).toHaveLength(1);
  });

  it("is made only from a gift card checkout with a matching signed price", async () => {
    const plain = session("cs_test_not_gift", 5000, { edgepress_giftcard: undefined });
    await send(plain);
    expect(await giftCardForSession("cs_test_not_gift")).toBeNull();
    // The marker signs another amount than was paid: not this site's checkout, no card.
    const forged = { ...session("cs_test_forged", 5000), amount_total: 9000 };
    await send(forged);
    expect(await giftCardForSession("cs_test_forged")).toBeNull();
    const order = { product: giftProduct(5000, "usd"), amount: 5000, currency: "usd", sessionId: "cs_x" };
    expect(giftFromSession({ metadata: { edgepress_giftcard: "1", gift_to_email: "bad" }, livemode: true }, order)).toMatchObject({ toEmail: undefined, test: false });
    expect(giftFromSession({ metadata: { edgepress_giftcard: "1" } }, { ...order, product: "Something else" })).toBeNull();
  });

  it("keeps the card when it is issued twice for the same session (retry after a crash)", async () => {
    const input = { amount: 2500, currency: "usd", sessionId: "cs_test_retry", locale: "en" };
    const a = await issueGiftCardForSession(input);
    const b = await issueGiftCardForSession(input);
    expect(a.created).toBe(true);
    expect(b).toMatchObject({ created: false, card: { code: a.card.code } });
  });
});

describe("gift cards at booking (4.0)", () => {
  const allDays = (h: object) => Object.fromEntries(["0", "1", "2", "3", "4", "5", "6"].map((k) => [k, h]));
  const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

  it("pays the deposit when the card covers it, otherwise is noted for the visit", async () => {
    await saveBookingConfig({ enabled: true, slotMinutes: 60, timeZone: "UTC", days: allDays({ start: "08:00", end: "20:00" }) as never, maxAdvanceDays: 30, minNoticeMinutes: 0, depositCurrency: "usd", giftCards: true, services: [{ id: "cut", name: "Cut", duration: 60, price: 60, deposit: 20 }] });
    const card = await issueGiftCard({ amount: 5000, currency: "usd" });
    const gift = { id: card.id, last4: card.code.slice(-4), balance: card.balance, currency: card.currency };
    const paid = await createBooking({ date: inDays(2), time: "09:00", name: "Ana", email: "ana@example.com", serviceId: "cut", depositReady: true, giftCard: gift });
    if ("error" in paid) throw new Error(paid.error);
    expect(paid).toMatchObject({ status: "confirmed", deposit: { amount: 2000, currency: "usd", paid: true, giftCard: card.id }, giftCard: { id: card.id } });
    expect(paid.expiresAt).toBeUndefined();
    // Too little left, or another currency: the deposit goes through Stripe as before.
    const small = await createBooking({ date: inDays(2), time: "11:00", name: "Bo", email: "bo@example.com", serviceId: "cut", depositReady: true, giftCard: { ...gift, balance: 1000 } });
    if ("error" in small) throw new Error(small.error);
    expect(small).toMatchObject({ status: "pending", deposit: { amount: 2000 }, giftCard: { id: card.id } });
    expect(small.deposit?.paid).toBeUndefined();
    const other = await createBooking({ date: inDays(2), time: "13:00", name: "Cy", email: "cy@example.com", serviceId: "cut", depositReady: true, giftCard: { ...gift, currency: "eur" } });
    if ("error" in other) throw new Error(other.error);
    expect(other.status).toBe("pending");
    expect((await getBooking(paid.id))?.deposit?.paid).toBe(true);
  });
});
