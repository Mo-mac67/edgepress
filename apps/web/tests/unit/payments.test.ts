import { beforeAll, describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Point the storage adapter at a throwaway fs dir BEFORE any store call.
beforeAll(() => {
  process.env.EDGEPRESS_STORAGE = "fs";
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "ep-pay-"));
});

import { checkoutMarker, paidCheckoutOrder, recordOrder, getOrders, markOrderNotificationQueued, recordOrderForNotification, verifyStripeSignature } from "@/lib/payments";

import { addWebhook, enqueueWebhook, listWebhookDeliveries } from "@/lib/webhooks";

const SECRET = "whsec_test_123";
const sign = (payload: string, t: number) => `t=${t},v1=${createHmac("sha256", SECRET).update(`${t}.${payload}`).digest("hex")}`;

describe("verifyStripeSignature", () => {
  const now = 1_800_000_000;
  const payload = JSON.stringify({ type: "checkout.session.completed" });

  it("accepts a valid signature within tolerance", () => {
    expect(verifyStripeSignature(payload, sign(payload, now - 60), SECRET, now)).toBe(true);
  });

  it("rejects a tampered payload", () => {
    expect(verifyStripeSignature(payload + "x", sign(payload, now), SECRET, now)).toBe(false);
  });

  it("rejects the wrong secret", () => {
    expect(verifyStripeSignature(payload, sign(payload, now), "whsec_other", now)).toBe(false);
  });

  it("rejects stale timestamps (replay protection)", () => {
    expect(verifyStripeSignature(payload, sign(payload, now - 3600), SECRET, now)).toBe(false);
  });

  it("rejects malformed headers", () => {
    expect(verifyStripeSignature(payload, "", SECRET, now)).toBe(false);
    expect(verifyStripeSignature(payload, "t=abc,v1=", SECRET, now)).toBe(false);
  });

  it("accepts a matching signature when Stripe sends multiple v1 values during key rotation", () => {
    expect(verifyStripeSignature(payload, `${sign(payload, now)},v1=${"0".repeat(64)}`, SECRET, now)).toBe(true);
  });
});

describe("orders (fs adapter)", () => {
  it("records a paid order and is idempotent per session (webhook retries)", async () => {
    const first = await recordOrder({ sessionId: "cs_1", product: "Course", amount: 4900, currency: "usd", email: "b@x.co" });
    expect(first?.status).toBe("paid");
    const retry = await recordOrder({ sessionId: "cs_1", product: "Course", amount: 4900, currency: "usd" });
    expect(retry).toBeNull();
    expect((await getOrders()).filter((o) => o.sessionId === "cs_1").length).toBe(1);
  });

  it("records one paid order when parallel notifications report the same session", async () => {
    const input = { sessionId: "cs_parallel", product: "Course", amount: 4900, currency: "usd" };
    const recorded = await Promise.all(Array.from({ length: 8 }, () => recordOrder(input)));
    expect(recorded.filter(Boolean)).toHaveLength(1);
    expect((await getOrders()).filter(order => order.sessionId === input.sessionId)).toHaveLength(1);
  });
});

it("retains a failed notification for Stripe to retry and enqueues one delivery", async () => {
  const input = { sessionId: "cs_notify", product: "Course", amount: 4900, currency: "usd" };
  const pending = await recordOrderForNotification(input);
  expect(pending).not.toBeNull();
  if (!pending) throw new Error("Missing pending order");
  // Simulate a crash before queueing. A repeat retrieves the same durable order.
  expect(await recordOrderForNotification(input)).toEqual(pending);

  const oldHosts = process.env.EDGEPRESS_OUTBOUND_HOSTS;
  process.env.EDGEPRESS_OUTBOUND_HOSTS = "example.com";
  try { expect(await addWebhook("https://example.com/fixture", ["order.paid"])).toHaveProperty("id"); }
  finally {
    if (oldHosts === undefined) delete process.env.EDGEPRESS_OUTBOUND_HOSTS;
    else process.env.EDGEPRESS_OUTBOUND_HOSTS = oldHosts;
  }
  await Promise.all([
    enqueueWebhook("order.paid", { order: pending }, pending.id),
    enqueueWebhook("order.paid", { order: pending }, pending.id),
  ]);
  expect((await listWebhookDeliveries()).filter(delivery => delivery.event === "order.paid")).toHaveLength(1);
  await markOrderNotificationQueued(pending.sessionId);
  expect(await recordOrderForNotification(input)).toBeNull();
  expect((await getOrders()).filter(order => order.sessionId === input.sessionId)).toHaveLength(1);
});

describe("paid Checkout session validation", () => {
  const price = { product: "Course", amount: 4900, currency: "usd" };
  const session = {
    id: "cs_checkout",
    object: "checkout.session",
    mode: "payment",
    payment_status: "paid",
    amount_total: price.amount,
    currency: price.currency,
    metadata: { product: price.product, edgepress_checkout: checkoutMarker(price) },
  };

  it("accepts a paid session associated with the installation and server-selected price", () => {
    expect(paidCheckoutOrder(session)).toEqual({ ...price, sessionId: session.id });
  });

  it("requires confirmed settlement and an unchanged installation marker", () => {
    expect(paidCheckoutOrder({ ...session, payment_status: "unpaid" })).toBeNull();
    expect(paidCheckoutOrder({ ...session, amount_total: price.amount + 1 })).toBeNull();
    expect(paidCheckoutOrder({ ...session, metadata: { product: price.product } })).toBeNull();
  });
});
