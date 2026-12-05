/**
 * 4.1: checks a GitHub build attestation (a Sigstore bundle) on its own, with WebCrypto only, so the admin's
 * one-click update no longer takes GitHub's word that an attestation exists. Runs on Workers and in Node.
 *
 * What is checked, against the Sigstore public-good trust root kept in sigstore-trust.ts:
 *   1. the signing certificate was issued by Fulcio (signature by the intermediate, which the root signed);
 *   2. it was issued to GitHub Actions (OIDC issuer) for one workflow file of one repository (the SAN), so only a
 *      run of that release workflow could have signed;
 *   3. the DSSE envelope (the in-toto statement) is signed by that certificate's key;
 *   4. Rekor's transparency log promised to include exactly this envelope (signed entry timestamp), at a time when
 *      the short-lived certificate was valid;
 *   5. the statement names the file's sha256 as a subject, and is SLSA provenance of that workflow and repository.
 * Any doubt fails closed with a reason. A bundle in a format this code does not know (for example a newer
 * transparency log without a signed entry timestamp) is refused: the toolkit's `gh attestation verify` still works.
 */
import { FULCIO_CHAIN, REKOR_KEYS } from "./sigstore-trust";

export class AttestationError extends Error {}

// ── Bytes ──────────────────────────────────────────────────
const b64 = (s: string): Uint8Array => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const utf8 = (b: Uint8Array) => new TextDecoder().decode(b);
const enc = (s: string) => new TextEncoder().encode(s);
const eq = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
const buf = (b: Uint8Array): ArrayBuffer => { const c = new Uint8Array(b.byteLength); c.set(b); return c.buffer; };
async function sha256(b: Uint8Array): Promise<string> { return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", buf(b)))); }

// ── A small DER reader ─────────────────────────────────────
type Der = { tag: number; tlv: Uint8Array; value: Uint8Array };
function der(b: Uint8Array, pos = 0): Der {
  if (pos + 2 > b.length) throw new AttestationError("Malformed certificate");
  const tag = b[pos];
  let len = b[pos + 1], hdr = 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n < 1 || n > 4) throw new AttestationError("Malformed certificate");
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + b[pos + 2 + i];
    hdr += n;
  }
  if (pos + hdr + len > b.length) throw new AttestationError("Malformed certificate");
  return { tag, tlv: b.subarray(pos, pos + hdr + len), value: b.subarray(pos + hdr, pos + hdr + len) };
}
function kids(n: Der): Der[] {
  const out: Der[] = [];
  for (let p = 0; p < n.value.length; ) { const c = der(n.value, p); out.push(c); p += c.tlv.length; }
  return out;
}
function oid(v: Uint8Array): string {
  const parts = [Math.floor(v[0] / 40), v[0] % 40];
  let n = 0;
  for (let i = 1; i < v.length; i++) { n = n * 128 + (v[i] & 0x7f); if (!(v[i] & 0x80)) { parts.push(n); n = 0; } }
  return parts.join(".");
}
function time(n: Der): number {
  const s = utf8(n.value);
  const m = (n.tag === 0x17 ? /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/ : /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/).exec(s);
  if (!m) throw new AttestationError("Malformed certificate time");
  const y = n.tag === 0x17 ? (Number(m[1]) < 50 ? 2000 : 1900) + Number(m[1]) : Number(m[1]);
  return Date.UTC(y, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
}

const CURVES: Record<string, { name: string; size: number }> = { "1.2.840.10045.3.1.7": { name: "P-256", size: 32 }, "1.3.132.0.34": { name: "P-384", size: 48 } };
const HASHES: Record<string, string> = { "1.2.840.10045.4.3.2": "SHA-256", "1.2.840.10045.4.3.3": "SHA-384" };

type Cert = { tbs: Uint8Array; sigAlg: string; sig: Uint8Array; issuer: Uint8Array; subject: Uint8Array; notBefore: number; notAfter: number; spki: Uint8Array; curve: string; ext: Map<string, Uint8Array> };
export function parseCert(bytes: Uint8Array): Cert {
  const [tbsN, algN, sigN] = kids(der(bytes));
  const t = kids(tbsN);
  const i = t[0].tag === 0xa0 ? 1 : 0; // explicit version
  const [validity, spkiN] = [t[i + 3], t[i + 5]];
  const [nb, na] = kids(validity);
  const curveOid = oid(kids(kids(spkiN)[0])[1].value);
  const ext = new Map<string, Uint8Array>();
  const extWrap = t.slice(i + 6).find((n) => n.tag === 0xa3);
  if (extWrap) for (const e of kids(kids(extWrap)[0])) { const parts = kids(e); ext.set(oid(parts[0].value), parts[parts.length - 1].value); }
  if (sigN.tag !== 0x03) throw new AttestationError("Malformed certificate");
  return { tbs: tbsN.tlv, sigAlg: oid(kids(algN)[0].value), sig: sigN.value.subarray(1), issuer: t[i + 2].tlv, subject: t[i + 4].tlv, notBefore: time(nb), notAfter: time(na), spki: spkiN.tlv, curve: curveOid, ext };
}

/** ECDSA signature in DER (SEQUENCE of r, s) → the fixed-size r‖s WebCrypto wants. */
function rawSig(sig: Uint8Array, size: number): Uint8Array {
  const [r, s] = kids(der(sig));
  const fit = (v: Uint8Array) => { let x = v; while (x.length > size && x[0] === 0) x = x.subarray(1); if (x.length > size) throw new AttestationError("Malformed signature"); const o = new Uint8Array(size); o.set(x, size - x.length); return o; };
  const out = new Uint8Array(size * 2);
  out.set(fit(r.value), 0); out.set(fit(s.value), size);
  return out;
}
async function verifyEcdsa(spki: Uint8Array, curveOid: string, hash: string, sigDer: Uint8Array, data: Uint8Array): Promise<boolean> {
  const curve = CURVES[curveOid];
  if (!curve) throw new AttestationError("Unsupported key type");
  const key = await crypto.subtle.importKey("spki", buf(spki), { name: "ECDSA", namedCurve: curve.name }, false, ["verify"]);
  return crypto.subtle.verify({ name: "ECDSA", hash }, key, buf(rawSig(sigDer, curve.size)), buf(data));
}
/** `child` was signed by `parent`'s key. */
async function signedBy(child: Cert, parent: Cert): Promise<boolean> {
  const hash = HASHES[child.sigAlg];
  if (!hash || !eq(child.issuer, parent.subject)) return false;
  return verifyEcdsa(parent.spki, parent.curve, hash, child.sig, child.tbs);
}
const extString = (v: Uint8Array | undefined, derEncoded: boolean) => (v ? utf8(derEncoded ? der(v).value : v) : "");
function sanUris(c: Cert): string[] {
  const v = c.ext.get("2.5.29.17");
  return v ? kids(der(v)).filter((n) => n.tag === 0x86).map((n) => utf8(n.value)) : [];
}

const pae = (type: string, body: Uint8Array) => { const head = enc(`DSSEv1 ${enc(type).length} ${type} ${body.length} `); const o = new Uint8Array(head.length + body.length); o.set(head); o.set(body, head.length); return o; };

export type SigstoreBundle = {
  mediaType?: string;
  verificationMaterial?: {
    certificate?: { rawBytes?: string };
    x509CertificateChain?: { certificates?: { rawBytes?: string }[] };
    tlogEntries?: { logIndex?: string | number; logId?: { keyId?: string }; kindVersion?: { kind?: string }; integratedTime?: string | number; inclusionPromise?: { signedEntryTimestamp?: string }; canonicalizedBody?: string }[];
  };
  dsseEnvelope?: { payload?: string; payloadType?: string; signatures?: { sig?: string }[] };
};
export type Expectation = { digest: string; repo: string; workflow: string; issuer?: string };

/** Throws AttestationError unless `bundle` proves that `workflow` of `repo` built the file with this sha256. */
export async function verifyAttestation(bundle: SigstoreBundle, want: Expectation): Promise<{ signedAt: number; san: string }> {
  const vm = bundle.verificationMaterial ?? {};
  const env = bundle.dsseEnvelope;
  const leafB64 = vm.certificate?.rawBytes ?? vm.x509CertificateChain?.certificates?.[0]?.rawBytes;
  if (!leafB64 || !env?.payload || env.payloadType !== "application/vnd.in-toto+json" || env.signatures?.length !== 1 || !env.signatures[0].sig) throw new AttestationError("The attestation is not a signed in-toto statement");
  const leafDer = b64(leafB64);
  const leaf = parseCert(leafDer);

  // 1. Fulcio issued the certificate.
  const [inter, root] = FULCIO_CHAIN.map((c) => parseCert(b64(c)));
  if (!(await signedBy(inter, root)) || !(await signedBy(leaf, inter))) throw new AttestationError("The signing certificate was not issued by Sigstore's certificate authority");

  // 2. To this workflow of this repository, through GitHub Actions.
  const issuer = extString(leaf.ext.get("1.3.6.1.4.1.57264.1.8"), true) || extString(leaf.ext.get("1.3.6.1.4.1.57264.1.1"), false);
  if (issuer !== (want.issuer ?? "https://token.actions.githubusercontent.com")) throw new AttestationError("The attestation was not signed by GitHub Actions");
  const prefix = `https://github.com/${want.repo}/${want.workflow}@`;
  const san = sanUris(leaf).find((u) => u.toLowerCase().startsWith(prefix.toLowerCase()));
  if (!san) throw new AttestationError(`The attestation was signed by another workflow than ${want.repo}/${want.workflow}`);

  // 3. The statement is signed by that certificate.
  const payload = b64(env.payload);
  const sig = b64(env.signatures[0].sig);
  if (!(await verifyEcdsa(leaf.spki, leaf.curve, "SHA-256", sig, pae(env.payloadType, payload)))) throw new AttestationError("The attestation's signature does not match");

  // 4. Rekor promised to log exactly this envelope while the certificate was valid.
  const entry = vm.tlogEntries?.find((e) => e.inclusionPromise?.signedEntryTimestamp);
  const rekor = entry && REKOR_KEYS.find((k) => k.keyId === entry.logId?.keyId);
  if (!entry || !rekor || !entry.canonicalizedBody) throw new AttestationError("The attestation has no transparency log promise this site can check: update with the toolkit");
  const integrated = Number(entry.integratedTime), index = Number(entry.logIndex);
  if (!Number.isSafeInteger(integrated) || !Number.isSafeInteger(index)) throw new AttestationError("Malformed transparency log entry");
  const set = enc(JSON.stringify({ body: entry.canonicalizedBody, integratedTime: integrated, logID: hex(b64(rekor.keyId)), logIndex: index }));
  const rekorKey = der(b64(rekor.spki));
  const rekorCurve = oid(kids(kids(rekorKey)[0])[1].value);
  if (!(await verifyEcdsa(rekorKey.tlv, rekorCurve, "SHA-256", b64(entry.inclusionPromise!.signedEntryTimestamp!), set))) throw new AttestationError("The transparency log's promise does not match");
  const body = JSON.parse(utf8(b64(entry.canonicalizedBody))) as { kind?: string; spec?: { payloadHash?: { algorithm?: string; value?: string }; signatures?: { signature?: string; verifier?: string }[] } };
  const logged = body.spec?.signatures?.[0];
  const loggedCert = logged?.verifier ? utf8(b64(logged.verifier)).replace(/-----[^-]+-----|\s/g, "") : "";
  if (body.kind !== "dsse" || body.spec?.payloadHash?.value !== (await sha256(payload)) || logged?.signature !== env.signatures[0].sig || !eq(b64(loggedCert), leafDer)) throw new AttestationError("The transparency log entry is for another attestation");
  const at = integrated * 1000;
  if (at < leaf.notBefore || at > leaf.notAfter) throw new AttestationError("The attestation was logged outside its certificate's lifetime");
  if (at < Date.parse(rekor.validFrom) || at < Date.parse(FULCIO_VALID_FROM)) throw new AttestationError("The attestation is older than the trust root");

  // 5. Provenance of this file, from this workflow and repository.
  const st = JSON.parse(utf8(payload)) as { _type?: string; subject?: { digest?: { sha256?: string } }[]; predicateType?: string; predicate?: { buildDefinition?: { externalParameters?: { workflow?: { repository?: string; path?: string } } } } };
  if (!st.subject?.some((s) => s.digest?.sha256 === want.digest.toLowerCase())) throw new AttestationError("The attestation is for another file");
  const wf = st.predicate?.buildDefinition?.externalParameters?.workflow;
  if (st.predicateType !== "https://slsa.dev/provenance/v1" || wf?.repository?.toLowerCase() !== `https://github.com/${want.repo}`.toLowerCase() || wf?.path !== want.workflow) throw new AttestationError("The attestation describes another build");
  return { signedAt: at, san };
}
const FULCIO_VALID_FROM = "2022-04-13T20:06:15Z";
