import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/forms/[slug]/route";
import { addSubmission, getForm, type FormDef } from "@/lib/forms-store";
import { deleteMediaBlob, putMedia } from "@/lib/media-r2";
import { dispatchWebhook } from "@/lib/webhooks";

vi.mock("@/lib/forms-store", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/forms-store")>(),
  addSubmission: vi.fn(),
  getForm: vi.fn(),
}));
vi.mock("@/lib/rate-limit", () => ({ clientIp: () => "local", publicRateLimit: async () => true }));
vi.mock("@/lib/media-r2", () => ({ deleteMediaBlob: vi.fn(), putMedia: vi.fn() }));
vi.mock("@/lib/webhooks", () => ({ dispatchWebhook: vi.fn() }));

const form: FormDef = {
  id: "form-id",
  slug: "contact",
  name: "Contact",
  submitLabel: "Send",
  successMessage: "Thanks",
  createdAt: "2020-01-01T00:00:00.000Z",
  fields: [{ key: "name", label: "Name", type: "text", required: true }, { key: "photo", label: "Photo", type: "file" }],
};

function submit(body: BodyInit, contentType?: string) {
  const request = new Request("https://example.test/api/forms/contact", {
    method: "POST",
    body,
    headers: contentType ? { "Content-Type": contentType } : undefined,
  });
  return POST(request, { params: Promise.resolve({ slug: form.slug }) });
}

function multipartWithPhoto(name?: string): FormData {
  const body = new FormData();
  if (name) body.set("name", name);
  body.set("photo", new File([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])], "photo.png"));
  return body;
}

describe("public form persistence", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getForm).mockResolvedValue(form);
    vi.mocked(addSubmission).mockImplementation(async (_slug, data) => ({ id: "submission-id", data, createdAt: form.createdAt }));
  });

  it("does not persist uploads for invalid fields", async () => {
    const response = await submit(multipartWithPhoto());
    expect(response.status).toBe(422);
    expect(putMedia).not.toHaveBeenCalled();
    expect(addSubmission).not.toHaveBeenCalled();
  });

  it("keeps uploaded references server-owned", async () => {
    const body = JSON.stringify({ name: "Sample", photo: "/not-an-upload" });
    const response = await submit(body, "application/json");
    expect(response.status).toBe(201);
    expect(addSubmission).toHaveBeenCalledWith(form.slug, { name: "Sample" }, false, []);
  });

  it("cleans up files if the submission is not saved", async () => {
    vi.mocked(addSubmission).mockRejectedValue(new Error("storage unavailable"));
    const response = await submit(multipartWithPhoto("Sample"));
    expect(response.status).toBe(503);
    expect(putMedia).toHaveBeenCalledTimes(1);
    expect(deleteMediaBlob).toHaveBeenCalledWith(vi.mocked(putMedia).mock.calls[0][0]);
  });

  it("acknowledges the saved submission if a notification fails", async () => {
    vi.mocked(dispatchWebhook).mockRejectedValue(new Error("queue unavailable"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const response = await submit(multipartWithPhoto("Sample"));
      expect(response.status).toBe(201);
      expect(addSubmission).toHaveBeenCalledTimes(1);
      expect(deleteMediaBlob).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });
});

describe("plain HTML forms (3.8)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getForm).mockResolvedValue({ ...form, fields: [{ key: "name", label: "Name", type: "text", required: true }, { key: "ok", label: "Agree", type: "checkbox" }] });
    vi.mocked(addSubmission).mockImplementation(async (_slug, data) => ({ id: "submission-id", data, createdAt: form.createdAt }));
  });
  const post = (body: string) => POST(new Request("https://example.test/api/forms/contact?back=1", { method: "POST", body, headers: { "Content-Type": "application/x-www-form-urlencoded" } }), { params: Promise.resolve({ slug: "contact" }) });

  it("accepts a urlencoded post and answers with a page", async () => {
    const res = await post("name=Sara+K&ok=on");
    expect(res.status).toBe(201);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toContain("Thanks");
    expect(vi.mocked(addSubmission).mock.calls[0][1]).toEqual({ name: "Sara K", ok: true });
  });

  it("explains a missing field on a page, escaped", async () => {
    vi.mocked(getForm).mockResolvedValue({ ...form, fields: [{ key: "name", label: "<b>Name</b>", type: "text", required: true }] });
    const res = await post("x=1");
    expect(res.status).toBe(422);
    const text = await res.text();
    expect(text).toContain("&lt;b&gt;Name&lt;/b&gt; is required");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
  });
});
