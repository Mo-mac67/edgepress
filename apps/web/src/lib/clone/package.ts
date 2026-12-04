/**
 * Reads a clone package (the ZIP the clone command writes) in the admin's browser. Nothing is uploaded here.
 */
import { readZip } from "../zip-read";
import type { Capture, ClonePackage, ClonePage } from "./types";

const json = <T>(bytes: Uint8Array | undefined, what: string): T => {
  if (!bytes) throw new Error(`The package has no ${what}`);
  try { return JSON.parse(new TextDecoder().decode(bytes)) as T; } catch { throw new Error(`The package's ${what} cannot be read`); }
};

export async function readClonePackage(zip: Uint8Array): Promise<ClonePackage> {
  const files = await readZip(zip);
  const manifest = json<{ format?: string; version?: number; source?: string; startUrl?: string; createdAt?: string; login?: boolean; pages?: { n: number; url: string; path: string; title: string; file: string; shots?: { desktop?: string | null; mobile?: string | null } }[]; skipped?: { url: string; reason: string }[] }>(files.get("manifest.json"), "manifest.json");
  if (manifest.format !== "edgepress-clone") throw new Error("This ZIP is not an EdgePress clone package. Create one with: npm run clone -- https://your-site");
  if ((manifest.version ?? 0) > 1) throw new Error("This package was made by a newer EdgePress: update this site first");
  const index = json<Record<string, string>>(files.get("assets.json"), "assets.json");
  const assets = new Map<string, Uint8Array>();
  for (const [url, name] of Object.entries(index)) { const b = files.get(name); if (b && /^https?:\/\//.test(url)) assets.set(url, b); }
  const pages: ClonePage[] = [];
  for (const p of (manifest.pages ?? []).slice(0, 200)) {
    const capture = json<Capture>(files.get(p.file), p.file);
    if (!capture || !Array.isArray(capture.sections)) continue;
    pages.push({ n: p.n, url: p.url, path: p.path || "/", title: p.title || capture.meta?.title || p.path, capture, shots: { desktop: p.shots?.desktop ? files.get(p.shots.desktop) : undefined, mobile: p.shots?.mobile ? files.get(p.shots.mobile) : undefined } });
  }
  if (!pages.length) throw new Error("The package holds no pages");
  return { source: manifest.source ?? new URL(pages[0].url).origin, startUrl: manifest.startUrl ?? pages[0].url, createdAt: manifest.createdAt ?? "", login: !!manifest.login, pages, assets, skipped: manifest.skipped ?? [] };
}

/** A cloud capture: the HTML Browser Run returned, with the capture JSON the script wrote into it. */
export function captureFromSnapshot(html: string): Capture {
  const m = /<script[^>]*id="__ep_capture"[^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!m) throw new Error("The page did not finish loading in the cloud browser (no capture found)");
  return JSON.parse(m[1]) as Capture;
}
