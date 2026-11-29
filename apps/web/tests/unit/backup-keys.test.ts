import { beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const OLD = "old-admin-secret-0123456789abcdefghijklmnopqrstuv";
const NEW = "new-admin-secret-0123456789abcdefghijklmnopqrstuv";
beforeAll(() => {
  process.env.EDGEPRESS_STORAGE = "fs";
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "ep-backup-"));
  process.env.ADMIN_SECRET = OLD;
  delete process.env.EDGEPRESS_DATA_KEY; delete process.env.EDGEPRESS_DATA_KEYS; delete process.env.EDGEPRESS_PREVIOUS_ADMIN_SECRET;
});

describe("backup redaction, integrity and key rotation", () => {
  it("plain export redacts every credential; restoring it keeps the target's secrets", async () => {
    const { writeJsonDoc, readJsonDoc } = await import("@/lib/storage");
    const { exportRedacted, importAll, REDACTED } = await import("@/lib/backup");
    await writeJsonDoc("admin-config.json", { passwordHash: "pbkdf2-sha256$1$aa$bb", totp: { secret: "S", enabled: true }, brand: "x" });
    await writeJsonDoc("payments.json", { stripeSecretKey: "sk_live_x", stripeWebhookSecret: "whsec_x", currency: "cad" });
    const file = await exportRedacted();
    const text = JSON.stringify(file);
    for (const secret of ["pbkdf2-sha256$1$aa$bb", "sk_live_x", "whsec_x", '"S"']) expect(text).not.toContain(secret);
    expect((file.docs["payments.json"] as Record<string, unknown>).currency).toBe("cad");
    expect((file.docs["payments.json"] as Record<string, unknown>).stripeSecretKey).toBe(REDACTED);
    (file.docs["payments.json"] as Record<string, unknown>).currency = "usd";
    file.manifest = undefined;
    await importAll(file);
    const restored = await readJsonDoc<Record<string, unknown>>("payments.json", {});
    expect(restored).toMatchObject({ stripeSecretKey: "sk_live_x", stripeWebhookSecret: "whsec_x", currency: "usd" });
    expect((await readJsonDoc<Record<string, unknown>>("admin-config.json", {})).passwordHash).toBe("pbkdf2-sha256$1$aa$bb");
  });
  it("manifest catches truncated or modified backups and reports restorability", async () => {
    const { exportFull, importAll } = await import("@/lib/backup");
    const file = await exportFull();
    expect(file.manifest).toMatchObject({ restorable: true, count: Object.keys(file.docs).length });
    const truncated = { ...file, docs: { ...file.docs } };
    delete truncated.docs["payments.json"];
    await expect(importAll(truncated)).rejects.toThrow(/incomplete/);
    const tampered = { ...file, docs: { ...file.docs, "payments.json": { currency: "eur" } } };
    await expect(importAll(tampered)).rejects.toThrow(/checksum/);
  });
  it("rotating ADMIN_SECRET keeps documents, archives and pending checkout markers valid", async () => {
    const { readJsonDoc } = await import("@/lib/storage");
    const { exportFull } = await import("@/lib/backup");
    const { sealBackup, openBackup } = await import("@/lib/security");
    const { checkoutMarker, paidCheckoutOrder } = await import("@/lib/payments");
    const archive = sealBackup(await exportFull());
    const price = { product: "Consult", amount: 5000, currency: "cad" } as const;
    const marker = checkoutMarker(price);
    process.env.ADMIN_SECRET = NEW;
    process.env.EDGEPRESS_PREVIOUS_ADMIN_SECRET = OLD;
    expect((await readJsonDoc<Record<string, unknown>>("payments.json", {})).stripeSecretKey).toBe("sk_live_x");
    expect((openBackup(archive) as { docs: Record<string, unknown> }).docs["payments.json"]).toBeTruthy();
    const session = { object: "checkout.session", mode: "payment", payment_status: "paid", id: "cs_test_1", amount_total: 5000, currency: "cad", metadata: { product: "Consult", edgepress_checkout: marker } };
    expect(paidCheckoutOrder(session)).toMatchObject({ sessionId: "cs_test_1", amount: 5000 });
    delete process.env.EDGEPRESS_PREVIOUS_ADMIN_SECRET;
    expect(paidCheckoutOrder(session)).toBeNull();
    await expect(readJsonDoc("payments.json", {})).rejects.toThrow(/PREVIOUS_ADMIN_SECRET|DATA_KEYS/);
  });
});
