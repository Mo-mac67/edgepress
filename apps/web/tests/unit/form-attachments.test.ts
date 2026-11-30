import { beforeAll, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let dataDir = "";
beforeAll(() => {
  process.env.EDGEPRESS_STORAGE = "fs";
  process.env.EDGEPRESS_MEDIA = "fs";
  dataDir = mkdtempSync(join(tmpdir(), "ep-attach-"));
  process.env.DATA_DIR = dataDir;
});

const file = (key: string) => join(dataDir, "media", ...key.split("/"));

describe("form attachments are deleted with their submission or form", () => {
  it("deleting a submission removes its uploaded file (structured and legacy references)", async () => {
    const { putMedia } = await import("@/lib/media-r2");
    const { addSubmission, createForm, deleteSubmission, getSubmissions } = await import("@/lib/forms-store");
    const form = await createForm({ name: "Upload test", fields: [{ key: "doc", label: "Doc", type: "file" }] } as never);
    const slug = (form as { slug: string }).slug;
    const a = `form-uploads/${slug}/11111111-1111-4111-8111-111111111111.png`;
    const b = `form-uploads/${slug}/22222222-2222-4222-8222-222222222222.png`;
    await putMedia(a, new Uint8Array([1]), "image/png");
    await putMedia(b, new Uint8Array([2]), "image/png");
    const withFiles = await addSubmission(slug, { doc: `/api/media/${a}` }, false, [a]);
    const legacy = await addSubmission(slug, { doc: `/api/media/${b}` });
    expect(existsSync(file(a)) && existsSync(file(b))).toBe(true);
    expect(await deleteSubmission(slug, withFiles.id)).toBe(true);
    expect(existsSync(file(a))).toBe(false);
    expect(await deleteSubmission(slug, legacy.id)).toBe(true);
    expect(existsSync(file(b))).toBe(false);
    expect(await getSubmissions(slug)).toHaveLength(0);
  });
  it("deleting a form removes every attachment of every submission", async () => {
    const { putMedia } = await import("@/lib/media-r2");
    const { addSubmission, createForm, deleteForm } = await import("@/lib/forms-store");
    const slug = ((await createForm({ name: "Whole form", fields: [{ key: "doc", label: "Doc", type: "file" }] } as never)) as { slug: string }).slug;
    const keys = [1, 2].map(i => `form-uploads/${slug}/${i}${i}${i}${i}${i}${i}${i}${i}-0000-4000-8000-000000000000.png`);
    for (const k of keys) { await putMedia(k, new Uint8Array([3]), "image/png"); await addSubmission(slug, { doc: `/api/media/${k}` }, false, [k]); }
    expect(await deleteForm(slug)).toBe(true);
    for (const k of keys) expect(existsSync(file(k))).toBe(false);
  });
  it("never deletes files outside the form's own upload folder", async () => {
    const { putMedia } = await import("@/lib/media-r2");
    const { addSubmission, createForm, deleteSubmission } = await import("@/lib/forms-store");
    const slug = ((await createForm({ name: "Scope test", fields: [{ key: "doc", label: "Doc", type: "file" }] } as never)) as { slug: string }).slug;
    const other = "form-uploads/another-form/33333333-3333-4333-8333-333333333333.png";
    await putMedia(other, new Uint8Array([4]), "image/png");
    const sub = await addSubmission(slug, { doc: `/api/media/${other}` }, false, [other]);
    await deleteSubmission(slug, sub.id);
    expect(existsSync(file(other))).toBe(true);
  });
});
