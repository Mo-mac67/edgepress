/**
 * robots.txt, sitemaps and page addresses for the site clone (3.8). Plain JavaScript, shared by the clone
 * command (scripts/clone.mjs, run with Node) and the admin (cloud capture).
 */
/** The Disallow/Allow rules that apply to every robot ("User-agent: *"), and the sitemaps it names. */
/** @param {string} text @returns {{ rules: { allow: boolean, path: string }[], sitemaps: string[] }} */
export function parseRobots(text) {
  const groups = [], sitemaps = [];
  let current = null, lastWasAgent = false;
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase(), value = m[2].trim();
    if (key === "sitemap") { if (value) sitemaps.push(value); continue; }
    if (key === "user-agent") { if (!lastWasAgent) { current = { agents: [], rules: [] }; groups.push(current); } current.agents.push(value.toLowerCase()); lastWasAgent = true; continue; }
    lastWasAgent = false;
    if (current && (key === "disallow" || key === "allow")) current.rules.push({ allow: key === "allow", path: value });
  }
  const mine = groups.filter((g) => g.agents.some((a) => a.includes("edgepress"))), star = groups.filter((g) => g.agents.includes("*"));
  return { rules: (mine.length ? mine : star).flatMap((g) => g.rules).filter((r) => r.path), sitemaps };
}
/** Longest matching rule wins; Allow wins a tie (as Google does). `*` and `$` are understood. */
/** @param {{ allow: boolean, path: string }[]} rules @param {string} path */
export function robotsAllows(rules, path) {
  let best = null;
  for (const r of rules) {
    const re = new RegExp("^" + r.path.replace(/[.+?^${}()|[\]\\]/g, (c) => (c === "$" ? "$" : "\\" + c)).replace(/\\\$$/, "$").replace(/\*/g, ".*"));
    if (re.test(path) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r;
  }
  return !best || best.allow;
}
/** @param {string} xml @returns {string[]} */
export function sitemapUrls(xml) { return [...String(xml ?? "").matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, "&")); }
/** One address per page: no fragment, no trailing index.html, tracking parameters dropped. */
/** @param {string} u @param {string} [base] @returns {string} */
export function normalizeUrl(u, base) {
  try {
    const x = new URL(u, base);
    x.hash = "";
    for (const k of [...x.searchParams.keys()]) if (/^(utm_|fbclid|gclid|mc_|ref$)/i.test(k)) x.searchParams.delete(k);
    x.pathname = x.pathname.replace(/\/index\.html?$/i, "/");
    return x.href;
  } catch { return ""; }
}
