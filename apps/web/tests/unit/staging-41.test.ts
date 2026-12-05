import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

beforeAll(() => {
  process.env.EDGEPRESS_STORAGE = "fs";
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "ep-staging41-"));
  process.env.ADMIN_SECRET = "staging-41-test-secret-not-for-production-1234567";
});
afterEach(() => { delete process.env.EDGEPRESS_STAGING; delete process.env.EDGEPRESS_STAGING_EMAIL_TO; delete process.env.EDGEPRESS_STAGING_SMS_TO; delete process.env.RESEND_API_KEY; delete process.env.STRIPE_SECRET_KEY; vi.unstubAllGlobals(); });

import { emailApiKey, resendFetch } from "@/lib/outbound";
import { sendSms } from "@/lib/sms";
import { saveIntegrations } from "@/lib/integrations";
import { getPaymentsConfig } from "@/lib/payments";
import { anonymize, importAll, isPersonalDocument } from "@/lib/backup";
import { readJsonDoc } from "@/lib/storage";

describe("a staging copy never reaches real customers (4.1)", () => {
  it("emails only the listed test addresses", async () => {
    process.env.EDGEPRESS_STAGING = "1";
    process.env.RESEND_API_KEY = "re_test_key_for_staging_check";
    expect(emailApiKey()).toBeUndefined(); // no test address listed: no email at all
    process.env.EDGEPRESS_STAGING_EMAIL_TO = "delivered@resend.dev";
    expect(emailApiKey()).toBe("re_test_key_for_staging_check");
    const sent: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); return new Response("{}"); }));
    const skipped = await (await resendFetch("https://api.resend.com/emails", { method: "POST", body: JSON.stringify({ to: "real.customer@example.com", subject: "x" }) })).json();
    expect(skipped.skipped).toBe(true);
    expect(sent).toHaveLength(0);
    await resendFetch("https://api.resend.com/emails", { method: "POST", body: JSON.stringify({ to: ["real.customer@example.com", "Delivered@resend.dev"], cc: "boss@example.com", subject: "x" }) });
    expect(sent).toEqual([{ to: ["Delivered@resend.dev"], cc: [], bcc: [], subject: "x" }]);
  });

  it("texts only the listed test numbers", async () => {
    process.env.EDGEPRESS_STAGING = "1";
    await saveIntegrations({ twilio: { sid: `AC${"1".repeat(32)}`, token: "2".repeat(32), from: "+15005550006" } });
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init: RequestInit) => { calls.push(String(init.body)); return new Response(JSON.stringify({ sid: "SM1" })); }));
    expect(await sendSms("+14165550123", "hi")).toMatchObject({ ok: false, error: expect.stringMatching(/Staging copy/) });
    process.env.EDGEPRESS_STAGING_SMS_TO = "+1 416 555 0123";
    expect(await sendSms("+14165550123", "hi")).toEqual({ ok: true, sid: "SM1" });
    expect(calls).toHaveLength(1);
  });

  it("takes payments only in Stripe's test mode", async () => {
    process.env.EDGEPRESS_STAGING = "1";
    process.env.STRIPE_SECRET_KEY = "sk_live_real_money";
    expect(await getPaymentsConfig()).toEqual({});
    process.env.STRIPE_SECRET_KEY = "sk_test_rehearsal";
    expect((await getPaymentsConfig()).stripeSecretKey).toBe("sk_test_rehearsal");
  });

  it("makes customers anonymous when a backup is restored into it", async () => {
    expect(isPersonalDocument("booking-item-1.json")).toBe(true);
    expect(isPersonalDocument("cms-pages.json")).toBe(false);
    const doc = { id: "b1", name: "Jane Doe", email: "jane@example.com", phone: "+14165550123", note: "Gate code 1234", slot: "2026-12-10T10:00", deposit: { amount: 2000 } };
    expect(anonymize(doc)).toEqual({ id: "b1", name: expect.stringMatching(/^Customer \d{5}$/), email: expect.stringMatching(/^person-\d{5}@example\.invalid$/), note: "(hidden on the staging copy)", slot: "2026-12-10T10:00", deposit: { amount: 2000 } });
    process.env.EDGEPRESS_STAGING = "1";
    await importAll({ version: 1, exportedAt: "", storage: "fs", docs: { "booking-item-b1.json": doc, "cms-settings.json": { brandName: "Shop", email: "hello@shop.example" } } });
    const stored = await readJsonDoc<Record<string, unknown>>("booking-item-b1.json", {});
    expect(JSON.stringify(stored)).not.toMatch(/Jane|jane@|416555|1234/);
    expect((await readJsonDoc<Record<string, unknown>>("cms-settings.json", {})).email).toBe("hello@shop.example"); // site content is kept
  });
});
