import { describe, expect, it, vi } from "vitest";
import { csvTextCell, parseCsv, toCsv } from "@edgepress/core/csv";
import { GET as getBackup, POST as postBackup } from "@/app/api/admin/backup/route";
import { POST as confirmNewsletter } from "@/app/api/newsletter/confirm/route";
import { getRole } from "@/lib/admin-auth";
import { exportAll, importAll } from "@/lib/backup";
import { confirmSubscription } from "@/lib/newsletter-store";

vi.mock("@/lib/admin-auth", () => ({ getRole: vi.fn() }));
vi.mock("@/lib/backup", () => ({ exportAll: vi.fn(), exportFull: vi.fn(), exportRedacted: vi.fn(), importAll: vi.fn() }));
vi.mock("@/lib/newsletter-store", () => ({ confirmSubscription: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ clientIp: () => "local", publicRateLimit: async () => true }));
vi.mock("@/lib/sandbox", () => ({ sandboxBlocks: () => false }));
const reauthGate = vi.hoisted(() => ({ deny: false }));
vi.mock("@/lib/reauth", async () => {
  const { NextResponse } = await import("next/server");
  return { requireReauth: async () => (reauthGate.deny ? NextResponse.json({ reauth: true }, { status: 401 }) : null) };
});

describe("spreadsheet exports", () => {
  it("keeps formula-like text literal and preserves typed numbers", () => {
    expect(parseCsv(toCsv(["text", "number"], [{ text: "+reference", number: -3 }]))[1]).toEqual(["'+reference", "-3"]);
    expect(csvTextCell('a,"b"')).toBe('"a,""b"""');
  });
});

describe("backup requests", () => {
  it("rejects scheduled archives sent by GET without reading data", async () => {
    const response = await getBackup(new Request("https://example.test/api/admin/backup?archive=1"));
    expect(response.status).toBe(405);
    expect(exportAll).not.toHaveBeenCalled();
  });

  it("rejects oversized restores before parsing or writing", async () => {
    vi.mocked(getRole).mockResolvedValueOnce("super");
    const response = await postBackup(new Request("https://example.test/api/admin/backup", {
      method: "POST", headers: { "Content-Length": String(17 * 1024 * 1024) }, body: "{}",
    }));
    expect(response.status).toBe(413);
    expect(importAll).not.toHaveBeenCalled();
  });

  it("refuses a restore without a fresh owner confirmation", async () => {
    vi.mocked(getRole).mockResolvedValueOnce("super");
    reauthGate.deny = true;
    const response = await postBackup(new Request("https://example.test/api/admin/backup", { method: "POST", body: "{}" }));
    reauthGate.deny = false;
    expect(response.status).toBe(401);
    expect(importAll).not.toHaveBeenCalled();
  });
});

describe("newsletter confirmation", () => {
  it("rejects oversized requests before trying to confirm", async () => {
    const response = await confirmNewsletter(new Request("https://example.test/api/newsletter/confirm", {
      method: "POST", body: new URLSearchParams({ token: "x".repeat(1024) }),
    }));
    expect(response.status).toBe(413);
    expect(confirmSubscription).not.toHaveBeenCalled();
  });
});
