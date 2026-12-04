import "server-only";
import { readJsonDoc, writeJsonDoc } from "./storage";
import pkg from "../../package.json";

/**
 * Update notifications: every install checks the upstream repo's latest
 * GitHub Release (public API, no token) at most once per day and surfaces a
 * quiet banner in the admin when the operator sets EDGEPRESS_UPDATE_REPO.
 */

export const APP_VERSION: string = pkg.version;
const TTL_MS = 24 * 3600_000;

export interface UpdateInfo {
  current: string;
  latest: string | null;
  url: string | null;
  updateAvailable: boolean;
  checkedAt: string;
}

/**
 * True when `latest` is a strictly newer semver than `current`. Pure. A release candidate (4.0.0-rc.2) comes before
 * its final release (4.0.0) and after the candidates before it (4.0.0-rc.1), so a site running a candidate is told
 * about the final release. (The check only ever reads GitHub's "latest" release, which is never a candidate.)
 */
export function isNewerVersion(latest: string, current: string): boolean {
  const parse = (v: string) => {
    const [core, pre = ""] = v.trim().replace(/^v/, "").split("-", 2);
    const [M, m, p] = core.split(".").map((n) => parseInt(n, 10) || 0);
    return { core: [M ?? 0, m ?? 0, p ?? 0], pre: pre.split(".").filter(Boolean) };
  };
  const l = parse(latest), c = parse(current);
  for (let i = 0; i < 3; i++) if (l.core[i] !== c.core[i]) return l.core[i] > c.core[i];
  if (!l.pre.length || !c.pre.length) return !l.pre.length && !!c.pre.length; // final > candidate
  for (let i = 0; i < Math.max(l.pre.length, c.pre.length); i++) {
    const a = l.pre[i], b = c.pre[i];
    if (a === undefined) return false; // fewer fields sort first (rc < rc.1)
    if (b === undefined) return true;
    if (a === b) continue;
    const na = /^\d+$/.test(a), nb = /^\d+$/.test(b);
    if (na && nb) return Number(a) > Number(b);
    if (na !== nb) return !na; // numbers sort before words
    return a > b;
  }
  return false;
}

export async function checkForUpdate(): Promise<UpdateInfo> {
  const off: UpdateInfo = { current: APP_VERSION, latest: null, url: null, updateAvailable: false, checkedAt: new Date().toISOString() };
  const repository = process.env.EDGEPRESS_UPDATE_REPO?.trim() ?? "";
  if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(repository)) return off;
  const cacheKey = `update-check-${repository.toLowerCase().replace("/", "_")}.json`;

  const cached = await readJsonDoc<UpdateInfo | null>(cacheKey, null);
  if (cached && Date.now() - new Date(cached.checkedAt).getTime() < TTL_MS) {
    // Re-derive against the RUNNING version (the install may have upgraded).
    return { ...cached, current: APP_VERSION, updateAvailable: !!cached.latest && isNewerVersion(cached.latest, APP_VERSION) };
  }

  try {
    const res = await fetch(`https://api.github.com/repos/${repository}/releases/latest`, {
      headers: { accept: "application/vnd.github+json", "user-agent": "edgepress-update-check" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return cached ?? off;
    const rel = (await res.json()) as { tag_name?: string; html_url?: string };
    const latest = rel.tag_name ?? null;
    const info: UpdateInfo = {
      current: APP_VERSION,
      latest,
      url: rel.html_url ?? null,
      updateAvailable: !!latest && isNewerVersion(latest, APP_VERSION),
      checkedAt: new Date().toISOString(),
    };
    await writeJsonDoc(cacheKey, info);
    return info;
  } catch {
    return cached ?? off; // offline installs just never see the banner
  }
}
