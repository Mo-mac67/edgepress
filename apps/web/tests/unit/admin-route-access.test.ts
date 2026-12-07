import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getMarketplace, POST as changeMarketplace } from "@/app/api/admin/marketplace/route";
import { DELETE as deleteLeadRoute } from "@/app/api/leads/[id]/route";
import { GET as getTenderRoute } from "@/app/api/tenders/[id]/route";
import { getRole, hasAdminTab } from "@/lib/admin-auth";
import { deleteLead } from "@/lib/leads-store";
import { bidsForTender, getTender, listTenders } from "@/lib/tenders-store";
import { adminSetUserPassword, currentUser, listUsers, setBusinessVerified } from "@/lib/user-auth";

vi.mock("@/lib/admin-auth", () => ({ getRole: vi.fn(), hasAdminTab: vi.fn() }));
vi.mock("@/lib/audit-store", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/leads-store", () => ({ deleteLead: vi.fn() }));
vi.mock("@/lib/tenders-store", () => ({ bidCount: vi.fn(), listTenders: vi.fn(), bidsForTender: vi.fn(), getTender: vi.fn() }));
vi.mock("@/lib/user-auth", () => ({
  adminSetUserPassword: vi.fn(),
  currentUser: vi.fn(),
  listUsers: vi.fn(),
  setBusinessVerified: vi.fn(),
}));
vi.mock("@/lib/user-email", () => ({ sendUserEmail: vi.fn() }));

const params = { params: Promise.resolve({ id: "test-record" }) };

describe("admin route access", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getRole).mockResolvedValue("admin");
    vi.mocked(hasAdminTab).mockResolvedValue(false);
    vi.mocked(currentUser).mockResolvedValue(null);
    vi.mocked(listTenders).mockResolvedValue([]);
    vi.mocked(listUsers).mockResolvedValue([]);
  });

  it("keeps unrelated team roles from reading Marketplace data or deleting leads", async () => {
    expect((await getMarketplace()).status).toBe(401);
    expect(vi.mocked(hasAdminTab)).toHaveBeenCalledWith("marketplace");
    expect((await deleteLeadRoute(new Request("https://cms.example.com/api/leads/test-record"), params)).status).toBe(401);
    expect(vi.mocked(hasAdminTab)).toHaveBeenCalledWith("leads");
    expect(listUsers).not.toHaveBeenCalled();
    expect(deleteLead).not.toHaveBeenCalled();
  });

  it("permits Marketplace moderation and reserves account passwords for the owner", async () => {
    vi.mocked(hasAdminTab).mockImplementation(async tab => tab === "marketplace");
    vi.mocked(setBusinessVerified).mockResolvedValue(true);
    vi.mocked(adminSetUserPassword).mockResolvedValue(true);
    const change = (action: string) => changeMarketplace(new Request("https://cms.example.com/api/admin/marketplace", {
      method: "POST",
      body: JSON.stringify({ action, id: "test-record", verified: true, password: "Example temporary password" }),
    }));

    expect((await change("verify")).status).toBe(200);
    expect((await change("set-password")).status).toBe(403);
    expect(adminSetUserPassword).not.toHaveBeenCalled();
    expect(await (await getMarketplace()).json()).toMatchObject({ canManageAccounts: false });
    vi.mocked(getRole).mockResolvedValue("super");
    expect((await change("set-password")).status).toBe(200);
  });

  it("keeps pending projects and sealed bids private", async () => {
    const tender = {
      id: "test-record", ownerId: "owner", ownerName: "Project owner", status: "pending" as const,
      title: "Sample tender", description: "", location: "", category: "other",
      tags: [], lines: [], totalMin: 0, totalMax: 0, createdAt: "2026-01-01T00:00:00Z",
    };
    vi.mocked(getTender).mockResolvedValue(tender);
    vi.mocked(bidsForTender).mockResolvedValue([]);
    const read = () => getTenderRoute(new Request("https://cms.example.com/api/tenders/test-record"), params);

    expect((await read()).status).toBe(404);
    expect(bidsForTender).not.toHaveBeenCalled();
    vi.mocked(getTender).mockResolvedValue({ ...tender, status: "open" });
    const publicResponse = await (await read()).json();
    expect(publicResponse.tender).not.toHaveProperty("ownerId");
    expect(publicResponse).not.toHaveProperty("bids");

    vi.mocked(hasAdminTab).mockImplementation(async tab => tab === "marketplace");
    const moderatorResponse = await (await read()).json();
    expect(moderatorResponse.tender).toHaveProperty("ownerId", "owner");
    expect(moderatorResponse).toHaveProperty("bids", []);
  });
});
