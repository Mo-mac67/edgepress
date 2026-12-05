import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AttestationError, verifyAttestation, type SigstoreBundle } from "@/lib/sigstore-verify";

// A real attestation: GitHub's build provenance for the EdgePress 4.0.0 update manifest (edgepress-update.json).
const BUNDLE = JSON.parse(readFileSync(join(import.meta.dirname, "..", "fixtures", "attestation", "edgepress-4.0.0-update.json"), "utf8")) as SigstoreBundle;
const MANIFEST = "1b27a41db383f9e0335f0ac0a5b2936deaca70e699a8e17c093732681f111f56";
const PACKAGE = "3336d44c27d2c4c2a1ba71f0dd237739381b39ca7a5fef9b781f11af6c8d4848";
const want = { digest: MANIFEST, repo: "Mo-mac67/edgepress", workflow: ".github/workflows/release.yml" };
const clone = (): SigstoreBundle => JSON.parse(JSON.stringify(BUNDLE));
const fails = async (b: SigstoreBundle, w = want) => { try { await verifyAttestation(b, w); return ""; } catch (e) { expect(e).toBeInstanceOf(AttestationError); return (e as Error).message; } };

describe("checking a build attestation on its own (4.1)", () => {
  it("accepts GitHub's real attestation of the release, for each file it names", async () => {
    const r = await verifyAttestation(BUNDLE, want);
    expect(r.san).toBe("https://github.com/Mo-mac67/edgepress/.github/workflows/release.yml@refs/heads/main");
    expect(new Date(r.signedAt).toISOString()).toMatch(/^2026-12-04T22:2\d/);
    await expect(verifyAttestation(BUNDLE, { ...want, digest: PACKAGE })).resolves.toBeTruthy();
  });

  it("refuses another file, repository or workflow", async () => {
    expect(await fails(BUNDLE, { ...want, digest: "0".repeat(64) })).toMatch(/another file/);
    expect(await fails(BUNDLE, { ...want, repo: "someone/edgepress" })).toMatch(/another workflow/);
    expect(await fails(BUNDLE, { ...want, workflow: ".github/workflows/ci.yml" })).toMatch(/another workflow/);
  });

  it("refuses a changed statement, signature, certificate or log promise", async () => {
    const statement = clone();
    const st = JSON.parse(atob(statement.dsseEnvelope!.payload!));
    st.subject[2].digest.sha256 = "f".repeat(64);
    statement.dsseEnvelope!.payload = btoa(JSON.stringify(st));
    expect(await fails(statement, { ...want, digest: "f".repeat(64) })).toMatch(/signature does not match/);

    const sig = clone();
    const s = sig.dsseEnvelope!.signatures![0].sig!;
    sig.dsseEnvelope!.signatures![0].sig = s.slice(0, 20) + (s[20] === "A" ? "B" : "A") + s.slice(21);
    expect(await fails(sig)).not.toBe("");

    const cert = clone();
    const raw = Uint8Array.from(atob(cert.verificationMaterial!.certificate!.rawBytes!), (c) => c.charCodeAt(0));
    raw[raw.length - 80] ^= 1;
    cert.verificationMaterial!.certificate!.rawBytes = btoa(String.fromCharCode(...raw));
    expect(await fails(cert)).not.toBe("");

    const set = clone();
    set.verificationMaterial!.tlogEntries![0].integratedTime = String(Number(set.verificationMaterial!.tlogEntries![0].integratedTime) + 1);
    expect(await fails(set)).toMatch(/promise does not match/);

    const none = clone();
    delete none.verificationMaterial!.tlogEntries![0].inclusionPromise;
    expect(await fails(none)).toMatch(/toolkit/);
  });

  it("refuses a self-made certificate and an empty bundle", async () => {
    const self = clone();
    // The issuer's own (root) certificate is not a leaf issued to the workflow.
    self.verificationMaterial!.certificate!.rawBytes = (await import("@/lib/sigstore-trust")).FULCIO_CHAIN[1];
    expect(await fails(self)).not.toBe("");
    expect(await fails({})).toMatch(/not a signed in-toto statement/);
  });
});
