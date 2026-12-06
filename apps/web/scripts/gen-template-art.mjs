// Writes the built-in site templates' default pictures (public/site-templates/<id>/*.svg): abstract artwork in
// each template's colours and its own motif (petals for the salon, plates for the bistro, a floor plan for the
// builder…), made here: no stock photos, nothing to license. Owners replace them with their own photos, or with
// generated ones (Workers AI) when they install a template.
//   node scripts/gen-template-art.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = join(import.meta.dirname, "..", "public", "site-templates");
/** dark, mid, accent, soft, light (keep in step with src/lib/site-templates.ts). */
const PALETTES = {
  salon: ["#2a1d21", "#6a4850", "#c9897a", "#f0d5cd", "#fffaf8"],
  bistro: ["#1f140e", "#5a3622", "#d9822b", "#f3d7b4", "#fbf6ef"],
  clinic: ["#0b2537", "#1d4e6b", "#2a9d8f", "#cdeeea", "#f6fbfc"],
  builder: ["#14191f", "#2b3540", "#f59e0b", "#fde2b0", "#f6f7f8"],
  portfolio: ["#0b0b0d", "#2a2a31", "#e8c46a", "#8a7a55", "#f2f0ea"],
  counsel: ["#0d1830", "#1f3260", "#c9a227", "#efe3b8", "#f8f7f3"],
  pulse: ["#070b16", "#17223b", "#a3e635", "#3b5212", "#f4f7fb"],
  gather: ["#1a1c2b", "#3b3f5c", "#e07a5f", "#f6d5cb", "#fbf8f5"],
};

// A small deterministic random, so the art is the same on every run.
function rng(seed) { let s = 0; for (const ch of seed) s = (s * 31 + ch.charCodeAt(0)) >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
const f = (n) => Math.round(n * 10) / 10;
const lum = (hex) => { const n = parseInt(hex.slice(1), 16); return 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255); };
const colours = ([dark, mid, accent, soft, light]) => ({ dark, mid, accent, soft, light });
const svg = (w, h, body, defs = "") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid slice">${defs ? `<defs>${defs}</defs>` : ""}${body}</svg>`;

/* Each motif draws on a w×h canvas; `v` (0…6) varies the composition; `big` is the hero. */
const MOTIFS = {
  // Petals: a flower of soft ellipses, and scattered petals.
  salon(r, { accent, soft, light }, w, h, v, big, ink) {
    const cx = big ? w * 0.72 : w * (0.35 + r() * 0.3), cy = big ? h * 0.42 : h * (0.4 + r() * 0.2), R = big ? h * 0.36 : h * (0.26 + r() * 0.08);
    const n = 5 + (v % 3);
    const petals = Array.from({ length: n }, (_, i) => `<ellipse cx="${f(cx)}" cy="${f(cy - R * 0.55)}" rx="${f(R * 0.34)}" ry="${f(R * 0.62)}" transform="rotate(${f((360 / n) * i + v * 9)} ${f(cx)} ${f(cy)})" fill="${i % 2 ? soft : accent}" opacity="${big ? 0.5 : 0.85}"/>`).join("");
    const scatter = Array.from({ length: big ? 9 : 4 }, () => `<ellipse cx="${f(r() * w)}" cy="${f(r() * h)}" rx="${f(8 + r() * 16)}" ry="${f(18 + r() * 26)}" transform="rotate(${f(r() * 180)})" fill="${soft}" opacity="${f(0.25 + r() * 0.3)}"/>`).join("");
    if (!big && v % 3 === 2) {
      // A small bouquet: three flowers.
      return scatter + [[0.3, 0.35, 0.5], [0.62, 0.55, 0.62], [0.36, 0.75, 0.4]].map(([x, y, k], j) => Array.from({ length: n }, (_, i) => `<ellipse cx="${f(w * x)}" cy="${f(h * y - R * k * 0.55)}" rx="${f(R * k * 0.34)}" ry="${f(R * k * 0.62)}" transform="rotate(${f((360 / n) * i + j * 20)} ${f(w * x)} ${f(h * y)})" fill="${(i + j) % 2 ? soft : accent}" opacity=".85"/>`).join("") + `<circle cx="${f(w * x)}" cy="${f(h * y)}" r="${f(R * k * 0.16)}" fill="${ink}"/>`).join("");
    }
    return `${scatter}${petals}<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(R * 0.16)}" fill="${big ? light : ink}" opacity=".9"/>`;
  },
  // Plates from above: rims, a bowl, cutlery.
  bistro(r, { mid, accent, soft, light }, w, h, v, big) {
    const plate = (x, y, R) => `<circle cx="${f(x)}" cy="${f(y)}" r="${f(R)}" fill="${light}" opacity="${big ? 0.16 : 0.95}"/><circle cx="${f(x)}" cy="${f(y)}" r="${f(R * 0.72)}" fill="none" stroke="${big ? soft : soft}" stroke-width="${f(R * 0.03)}" opacity="${big ? 0.35 : 1}"/><circle cx="${f(x)}" cy="${f(y)}" r="${f(R * 0.42)}" fill="${v % 2 ? accent : mid}" opacity="${big ? 0.45 : 0.9}"/>`;
    const fork = (x, y, L) => `<rect x="${f(x)}" y="${f(y)}" width="${f(L * 0.06)}" height="${f(L)}" rx="${f(L * 0.03)}" fill="${soft}" opacity="${big ? 0.3 : 0.9}"/>`;
    if (big) return `${plate(w * 0.74, h * 0.4, h * 0.34)}${plate(w * 0.98, h * 0.88, h * 0.22)}${plate(w * 0.5, h * 0.06, h * 0.14)}${fork(w * 0.9, h * 0.18, h * 0.4)}${fork(w * 0.93, h * 0.18, h * 0.4)}`;
    const x = w * (0.42 + r() * 0.16), y = h * (0.45 + r() * 0.1);
    if (v % 3 === 1) {
      // Coffee from above: saucer, cup, handle.
      return `<circle cx="${f(x)}" cy="${f(y)}" r="${f(h * 0.3)}" fill="${light}" opacity=".95"/><circle cx="${f(x)}" cy="${f(y)}" r="${f(h * 0.19)}" fill="${soft}"/><circle cx="${f(x)}" cy="${f(y)}" r="${f(h * 0.15)}" fill="${mid}"/><rect x="${f(x + h * 0.17)}" y="${f(y - h * 0.035)}" width="${f(h * 0.12)}" height="${f(h * 0.07)}" rx="${f(h * 0.035)}" fill="${soft}"/><ellipse cx="${f(x - h * 0.03)}" cy="${f(y - h * 0.03)}" rx="${f(h * 0.06)}" ry="${f(h * 0.03)}" fill="${accent}" opacity=".7"/>`;
    }
    return `${plate(x, y, h * 0.36)}${fork(x + h * 0.44, y - h * 0.3, h * 0.6)}${v % 3 === 0 ? plate(w * 0.12, h * 0.15, h * 0.16) : ""}`;
  },
  // Calm waves, layered.
  clinic(r, { mid, accent, soft, light }, w, h, v, big) {
    return Array.from({ length: big ? 6 : 4 }, (_, i) => {
      const y0 = h * (0.35 + i * (big ? 0.1 : 0.15)), a = h * (0.05 + r() * 0.06), k = 1 + r();
      let d = `M0 ${f(y0)}`;
      for (let j = 0; j <= 24; j++) { const x = (w * j) / 24; d += ` L${f(x)} ${f(y0 + Math.sin((x / w) * Math.PI * 2 * k + i + v) * a)}`; }
      return `<path d="${d} V${h} H0 Z" fill="${[soft, accent, mid, light][(i + v) % 4]}" opacity="${big ? f(0.12 + i * 0.05) : f(0.35 + i * 0.15)}"/>`;
    }).join("");
  },
  // A floor plan on a blueprint grid, with an amber beam.
  builder(r, { accent, soft }, w, h, v, big, ink) {
    const step = big ? 40 : 32;
    let grid = "";
    for (let x = 0; x <= w; x += step) grid += `<path d="M${x} 0V${h}" stroke="${big ? soft : ink}" stroke-opacity="${big ? 0.06 : 0.12}"/>`;
    for (let y = 0; y <= h; y += step) grid += `<path d="M0 ${y}H${w}" stroke="${big ? soft : ink}" stroke-opacity="${big ? 0.06 : 0.12}"/>`;
    const ox = big ? w * 0.52 : w * 0.18, oy = big ? h * 0.14 : h * 0.18, W = big ? w * 0.4 : w * 0.64, H = big ? h * 0.6 : h * 0.62;
    const sw = big ? 4 : 6, col = big ? soft : ink;
    const rooms = `<rect x="${f(ox)}" y="${f(oy)}" width="${f(W)}" height="${f(H)}" fill="none" stroke="${col}" stroke-width="${sw}" opacity="${big ? 0.35 : 0.9}"/><path d="M${f(ox + W * (0.45 + (v % 3) * 0.05))} ${f(oy)}V${f(oy + H * 0.6)}M${f(ox)} ${f(oy + H * 0.6)}H${f(ox + W * 0.3)}M${f(ox + W * 0.45)} ${f(oy + H * 0.6)}H${f(ox + W)}" stroke="${col}" stroke-width="${sw}" opacity="${big ? 0.35 : 0.9}"/><path d="M${f(ox + W * 0.3)} ${f(oy + H * 0.6)}a${f(W * 0.15)} ${f(W * 0.15)} 0 0 1 ${f(W * 0.15)} ${f(-W * 0.15)}" fill="none" stroke="${col}" stroke-width="2" opacity="${big ? 0.3 : 0.7}"/>`;
    const beam = `<rect x="${f(-w * 0.1)}" y="${f(h * (big ? 0.74 : 0.82))}" width="${f(w * 1.2)}" height="${f(h * 0.05)}" fill="${accent}" opacity="${big ? 0.5 : 0.95}" transform="rotate(${big ? -8 : -12 + v * 3} ${f(w / 2)} ${f(h / 2)})"/>`;
    return grid + rooms + beam;
  },
  // Bauhaus geometry.
  portfolio(r, { mid, accent, soft, light }, w, h, v, big) {
    const s = big ? h * 0.5 : h * 0.42, x = big ? w * 0.62 : w * (0.2 + (v % 3) * 0.12), y = big ? h * 0.18 : h * 0.18;
    const pieces = [
      `<circle cx="${f(x + s * 0.5)}" cy="${f(y + s * 0.5)}" r="${f(s * 0.5)}" fill="${accent}" opacity="${big ? 0.55 : 1}"/>`,
      `<rect x="${f(x + s * 0.55)}" y="${f(y + s * 0.35)}" width="${f(s * 0.9)}" height="${f(s * 0.9)}" fill="${mid}" opacity="${big ? 0.7 : 1}"/>`,
      `<path d="M${f(x - s * 0.1)} ${f(y + s * 1.4)} L${f(x + s * 0.5)} ${f(y + s * 0.6)} L${f(x + s * 1.1)} ${f(y + s * 1.4)} Z" fill="${soft}" opacity="${big ? 0.5 : 0.9}"/>`,
      `<path d="M${f(x + s * 1.05)} ${f(y)} a${f(s * 0.35)} ${f(s * 0.35)} 0 0 1 0 ${f(s * 0.7)} Z" fill="${light}" opacity="${big ? 0.25 : 0.9}"/>`,
    ];
    return v % 2 ? pieces.reverse().join("") : pieces.join("");
  },
  // Arches and columns in fine gold lines.
  counsel(r, { dark, mid, accent }, w, h, v, big, ink) {
    const n = big ? 5 : 3, aw = big ? w * 0.08 : w * 0.18, gap = aw * 0.5, x0 = big ? w * 0.5 : w * 0.12, base = big ? h * 0.92 : h * 0.86, top = big ? h * 0.22 : h * 0.24;
    return Array.from({ length: n }, (_, i) => {
      const x = x0 + i * (aw + gap);
      const fill = i === (v % n) ? (ink === dark && accent === ink ? mid : accent) : "none";
      return `<path d="M${f(x)} ${f(base)}V${f(top + aw / 2)}a${f(aw / 2)} ${f(aw / 2)} 0 0 1 ${f(aw)} 0V${f(base)}" fill="${fill}" fill-opacity="${big ? 0.35 : 0.85}" stroke="${big ? accent : ink}" stroke-width="${big ? 2 : 3}" stroke-opacity="${big ? 0.6 : 1}"/>`;
    }).join("") + `<path d="M${f(x0 - gap)} ${f(base)}H${f(x0 + n * (aw + gap))}" stroke="${accent}" stroke-width="3" opacity=".7"/>`;
  },
  // Diagonal speed stripes and a pulse line.
  pulse(r, { mid, accent }, w, h, v, big, ink) {
    const stripes = Array.from({ length: big ? 7 : 5 }, (_, i) => `<rect x="${f(w * (big ? 0.45 : 0.05) + i * w * (big ? 0.07 : 0.17))}" y="${f(-h * 0.2)}" width="${f(w * (big ? 0.025 : 0.06))}" height="${f(h * 1.4)}" fill="${i % 2 ? mid : accent}" opacity="${f((big ? 0.1 : 0.35) + i * 0.08)}" transform="skewX(-24)"/>`).join("");
    const y = h * (big ? 0.42 : 0.55);
    const pts = [[0, y], [w * 0.3, y], [w * 0.36, y - h * 0.18], [w * 0.42, y + h * 0.22], [w * 0.48, y - h * 0.3], [w * 0.54, y + h * 0.08], [w * 0.6, y], [w, y]].map(([a, b]) => `${f(a)},${f(b)}`).join(" ");
    return `${stripes}<polyline points="${pts}" fill="none" stroke="${big ? accent : ink}" stroke-width="${big ? 5 : 8}" stroke-linejoin="round" opacity="${big ? 0.75 : 0.95}"/>`;
  },
  // Warm bokeh and a string of lights.
  gather(r, { accent, soft, light }, w, h, v, big, ink) {
    const bokeh = Array.from({ length: big ? 26 : 14 }, () => `<circle cx="${f(r() * w)}" cy="${f(r() * h * 0.85)}" r="${f((big ? 18 : 14) + r() * (big ? 60 : 40))}" fill="${[accent, soft, light][Math.floor(r() * 3)]}" opacity="${f(0.12 + r() * 0.3)}"/>`).join("");
    const sag = h * (0.12 + (v % 3) * 0.04), y0 = h * (big ? 0.12 : 0.2);
    const line = `<path d="M0 ${f(y0)} Q ${f(w / 2)} ${f(y0 + sag * 2)} ${w} ${f(y0)}" fill="none" stroke="${big ? soft : ink}" stroke-width="2" opacity=".5"/>`;
    const bulbs = Array.from({ length: 9 }, (_, i) => { const t = (i + 0.5) / 9, x = t * w, y = (1 - t) * (1 - t) * y0 + 2 * (1 - t) * t * (y0 + sag * 2) + t * t * y0; return `<circle cx="${f(x)}" cy="${f(y + 10)}" r="${big ? 7 : 9}" fill="${big ? light : ink}" opacity=".9"/><circle cx="${f(x)}" cy="${f(y + 10)}" r="${big ? 22 : 24}" fill="${soft}" opacity=".18"/>`; }).join("");
    return bokeh + line + bulbs;
  },
};

function hero(id, pal) {
  const [dark, mid, accent] = pal;
  const r = rng(id + "hero");
  const defs = `<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${dark}"/><stop offset="1" stop-color="${mid}"/></linearGradient><radialGradient id="l" cx=".78" cy=".3" r=".6"><stop offset="0" stop-color="${accent}" stop-opacity=".35"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></radialGradient>`;
  return svg(1600, 900, `<rect width="1600" height="900" fill="url(#g)"/><rect width="1600" height="900" fill="url(#l)"/>${MOTIFS[id](r, colours(pal), 1600, 900, 0, true, pal[4])}`, defs);
}

function tile(id, n, pal) {
  const [dark, mid, accent, soft, light] = pal;
  const r = rng(`${id}tile${n}`);
  const bg = [mid, dark, soft, light, accent, dark][n % 6];
  const ink = lum(bg) > 150 ? dark : light; // lines and dots that show on this background
  return svg(800, 600, `<rect width="800" height="600" fill="${bg}"/>${MOTIFS[id](r, colours(pal), 800, 600, n, false, ink)}`);
}

function portrait(id, n, [dark, mid, accent, soft]) {
  const bg = [soft, mid, accent, soft][n % 4], body = [mid, soft, dark, accent][n % 4];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600"><rect width="600" height="600" fill="${bg}"/><circle cx="300" cy="235" r="105" fill="${body}" opacity=".9"/><path d="M110 600 C 120 440, 200 380, 300 380 S 480 440, 490 600 Z" fill="${body}" opacity=".9"/></svg>`;
}

for (const [id, pal] of Object.entries(PALETTES)) {
  const dir = join(OUT, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "hero.svg"), hero(id, pal));
  for (let n = 1; n <= 6; n++) writeFileSync(join(dir, `art${n}.svg`), tile(id, n, pal));
  for (let n = 1; n <= 4; n++) writeFileSync(join(dir, `person${n}.svg`), portrait(id, n, pal));
}
console.log(`art for ${Object.keys(PALETTES).length} templates -> ${OUT}`);
