import { vi } from "vitest";

// Unit tests never reach the network: every host name "resolves" to a public documentation address
// (TEST-NET-3) unless a test sets globalThis.__epDnsAnswer (tests/unit/safe-fetch.test.ts).
vi.mock("node:dns/promises", () => ({
  lookup: async () => {
    const address = (globalThis as { __epDnsAnswer?: string }).__epDnsAnswer ?? "203.0.113.10";
    return [{ address, family: address.includes(":") ? 6 : 4 }];
  },
}));
