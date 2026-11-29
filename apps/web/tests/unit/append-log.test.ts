import { beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let dataDir = "";
beforeAll(() => {
  process.env.EDGEPRESS_STORAGE = "fs";
  dataDir = mkdtempSync(join(tmpdir(), "ep-log-"));
  process.env.DATA_DIR = dataDir;
});

import { createLead, deleteLead, getLeads, updateLead } from "@/lib/leads-store";
import { readJsonDoc, writeJsonDoc } from "@/lib/storage";
import { addSubmission, createForm, deleteSubmission, getSubmissions } from "@/lib/forms-store";

const leadInput = (n: number) => ({
  locale: "en",
  name: `Lead ${n}`,
  email: `l${n}@example.com`,
  phone: "4165551212",
  city: "Toronto",
  projectType: "renovation" as const,
  read: false,
});

describe("race-safe lead writes (the lost-update fix)", () => {
  it("20 CONCURRENT submissions all survive", async () => {
    await Promise.all([...Array(20)].map((_, n) => createLead(leadInput(n))));
    const leads = await getLeads();
    expect(leads).toHaveLength(20); // old read-modify-write lost most of these
    expect(new Set(leads.map((l) => l.name)).size).toBe(20);
  });

  it("retains individual items and does not rewrite an aggregate on read", async () => {
    const files = readdirSync(dataDir);
    expect(files.filter((f) => f.startsWith("lead-item-"))).toHaveLength(20);
    expect(files).not.toContain("leads.json");
  });

  it("new leads after a read keep appearing", async () => {
    await createLead(leadInput(100));
    const leads = await getLeads();
    expect(leads.some((l) => l.name === "Lead 100")).toBe(true);
    expect(leads).toHaveLength(21);
  });
});

describe("race-safe form submissions", () => {
  it("concurrent submissions all survive + delete works on merged view", async () => {
    await createForm({ name: "Contact", fields: [{ key: "name", label: "Name", type: "text" }] });
    await Promise.all([...Array(10)].map((_, n) => addSubmission("contact", { name: `S${n}` })));
    let subs = await getSubmissions("contact");
    expect(subs).toHaveLength(10);

    const victim = subs[0];
    expect(await deleteSubmission("contact", victim.id)).toBe(true);
    subs = await getSubmissions("contact");
    expect(subs).toHaveLength(9);
    expect(subs.some((s) => s.id === victim.id)).toBe(false);
  });
});

describe("previously compacted records", () => {
  it("preserves unrelated leads during concurrent amendments and deletion", async () => {
    const leads = await getLeads();
    const [first, second, victim] = leads;
    await writeJsonDoc("leads.json", leads.slice(0, 3));
    const [, , , added] = await Promise.all([
      updateLead(first.id, { notes: "checked" }),
      updateLead(second.id, { read: true }),
      deleteLead(victim.id),
      createLead(leadInput(101)),
      getLeads(),
    ]);
    const final = await getLeads();
    expect(final.find(item => item.id === first.id)?.notes).toBe("checked");
    expect(final.find(item => item.id === second.id)?.read).toBe(true);
    expect(final.some(item => item.id === victim.id)).toBe(false);
    expect(final.some(item => item.id === added.id)).toBe(true);
    expect(final).toHaveLength(leads.length);
  });

  it("keeps old aggregate-only entries readable and respects deletion", async () => {
    const existing = await readJsonDoc("leads.json", []);
    const legacy = { ...leadInput(102), id: "legacy-test", createdAt: "2025-01-01T00:00:00Z", status: "new" };
    await writeJsonDoc("leads.json", [...existing, legacy]);
    expect((await getLeads()).some(item => item.id === legacy.id)).toBe(true);
    expect(await deleteLead(legacy.id)).toBe(true);
    expect((await getLeads()).some(item => item.id === legacy.id)).toBe(false);
  });
});

describe("append-log at scale", () => {
  it("keeps every record independent (no fold-on-read) without losing or resurrecting any", async () => {
    const { appendLogItem, readAppendLog, updateAppendLogItem } = await import("@edgepress/core/append-log");
    const { listJsonDocs } = await import("@/lib/storage");
    for (let i = 0; i < 520; i++) await appendLogItem("cmp-item-", `r${i}`, { id: `r${i}`, n: i });
    await updateAppendLogItem<{ id: string; n: number }>("cmp.json", "cmp-item-", "r3", () => null);
    const first = await readAppendLog<{ id: string; n: number }>("cmp.json", "cmp-item-");
    expect(first).toHaveLength(519);
    expect((await listJsonDocs("cmp-item-")).length).toBe(520);
    const again = await readAppendLog<{ id: string; n: number }>("cmp.json", "cmp-item-");
    expect(again.map((x) => x.id).sort()).toEqual(first.map((x) => x.id).sort());
    expect(again.some((x) => x.id === "r3")).toBe(false);
  });
});
