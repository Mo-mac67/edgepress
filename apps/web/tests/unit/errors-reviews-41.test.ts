import { beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

beforeAll(() => {
  process.env.EDGEPRESS_STORAGE = "fs";
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "ep-err41-"));
  process.env.ADMIN_SECRET = "errors-41-test-secret-not-for-production-123456";
});

import { getErrors, recordError, scrub } from "@/lib/error-log";

describe("error references (4.1)", () => {
  it("every reference handed out can be found in the log", async () => {
    const a = await recordError({ kind: "api", message: "Same failure", path: "/api/x" });
    const b = await recordError({ kind: "api", message: "Same failure", path: "/api/x" });
    expect(b).toBe(a); // a generated reference: the stored one is handed out again
    const p1 = await recordError({ kind: "page", ref: "digest-one", message: "Render failed", path: "/en/x" });
    const p2 = await recordError({ kind: "page", ref: "digest-two", message: "Render failed", path: "/en/x" });
    expect([p1, p2]).toEqual(["digest-one", "digest-two"]);
    const log = await getErrors();
    const api = log.find((e) => e.ref === a)!;
    const page = log.find((e) => e.ref === "digest-one")!;
    expect(api.count).toBe(2);
    expect(page.refs).toEqual(["digest-two"]);
    expect(log.filter((e) => e.message === "Render failed")).toHaveLength(1);
  });

  it("scrubs keys, tokens and personal data from messages and stacks", async () => {
    const msg = "Stripe said no for sk_live_51Habcdefghij (customer jane.doe@example.com, +1 416 555 0123, card 4242 4242 4242 4242) token=abcd1234efgh Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcdefghijk at https://x.test/cb?code=XYZ&state=1";
    const out = scrub(msg);
    for (const leak of ["sk_live_51H", "jane.doe", "416 555", "4242 4242", "abcd1234efgh", "eyJhbGci", "code=XYZ"]) expect(out).not.toContain(leak);
    expect(out).toContain("[stripe-key]");
    expect(out).toContain("[email]");
    const ref = await recordError({ kind: "api", message: msg, stack: `Error: ${msg}\n    at handler (/app/route.js:10:5)`, path: "/api/pay" });
    const e = (await getErrors()).find((x) => x.ref === ref)!;
    expect(JSON.stringify(e)).not.toMatch(/sk_live_51H|jane\.doe|4242 4242/);
    expect(e.stack).toContain("route.js:10:5"); // line numbers are kept
  });
});
