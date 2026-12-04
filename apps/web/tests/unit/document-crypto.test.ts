import { afterEach, expect, it, vi } from "vitest";
import { decodeDocument, encodeDocument } from "@edgepress/core/document-crypto";

afterEach(() => vi.unstubAllEnvs());

it("refuses to store private data when an explicit key is too short", () => {
  vi.stubEnv("ADMIN_SECRET", "an-otherwise-valid-admin-secret-for-tests");
  vi.stubEnv("EDGEPRESS_DATA_KEY", "short");
  expect(() => encodeDocument("lead-item-test.json", { email: "reader@example.com" })).toThrow(/32 characters/);
  expect(encodeDocument("public.json", { title: "Public" })).toEqual({ title: "Public" });
});

it("requires a key for private writes in production", () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("ADMIN_SECRET", undefined);
  vi.stubEnv("EDGEPRESS_DATA_KEY", undefined);
  expect(() => encodeDocument("payments.json", { fixture: true })).toThrow(/32 characters/);
});

it("keeps old private documents readable and encrypts new writes with a valid key", () => {
  vi.stubEnv("EDGEPRESS_DATA_KEY", "fixture-data-key-long-enough-for-2-6");
  const data = { fixture: true };
  expect(decodeDocument("payments.json", data)).toEqual(data);
  const encoded = encodeDocument("payments.json", data);
  expect(encoded).toMatchObject({ _edgepressEncrypted: 2 });
  expect(decodeDocument("payments.json", encoded)).toEqual(data);
});
