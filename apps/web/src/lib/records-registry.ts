/**
 * The business-record collections this app indexes (see @edgepress/core/records).
 * Imported by the storage wrappers so every write path knows them.
 */
import { defineCollection } from "@edgepress/core/records";

type Stamped = { createdAt?: string; updatedAt?: string; status?: string; start?: string };
const id = String.raw`([A-Za-z0-9_-]{1,120})`;

defineCollection({
  name: "leads",
  match: k => { const m = new RegExp(`^lead-item-${id}\\.json$`).exec(k); return m ? { id: m[1] } : null; },
  scanPrefix: () => "lead-item-",
  globs: ["lead-item-*.json"],
  fields: v => { const l = v as Stamped; return l?.createdAt ? { at: l.createdAt, status: l.status ?? null } : null; },
});

defineCollection({
  name: "submissions",
  match: k => { const m = new RegExp(`^form-sub-([a-z0-9-]{1,80})-item-${id}\\.json$`).exec(k); return m ? { id: m[2], ref: m[1] } : null; },
  scanPrefix: ref => (ref ? `form-sub-${ref}-item-` : "form-sub-"),
  globs: ["form-sub-*-item-*.json"],
  fields: v => { const s = v as Stamped & { spam?: boolean }; return s?.createdAt ? { at: s.createdAt, status: s.spam ? "spam" : "ok" } : null; },
});

defineCollection({
  name: "orders",
  // Paid orders (`order-paid-v3-<hash>`, value { order, notificationPending }) and pre-3.0 order items.
  match: k => {
    const m = /^order-paid-v3-([0-9a-f]{64})\.json$/.exec(k) ?? new RegExp(`^order-item-${id}\.json$`).exec(k);
    return m ? { id: m[1] } : null;
  },
  scanPrefix: () => "order-",
  globs: ["order-paid-v3-*.json", "order-item-*.json"],
  fields: v => {
    const o = ((v as { order?: Stamped })?.order ?? v) as Stamped | null;
    return o?.createdAt ? { at: o.createdAt, status: o.status ?? "paid" } : null;
  },
});

/** Content entries, one document per entry: `centry.<type>.<id>.json` (3.3+). */
defineCollection({
  name: "entries",
  match: k => { const m = new RegExp(`^centry\\.([a-z0-9-]{1,80})\\.${id}\\.json$`).exec(k); return m ? { id: m[2], ref: m[1] } : null; },
  scanPrefix: ref => (ref ? `centry.${ref}.` : "centry."),
  globs: ["centry.*.*.json"],
  fields: v => { const e = v as Stamped; return e?.updatedAt ? { at: e.updatedAt, status: e.status ?? null } : null; },
});

/** Bookings, one document per booking: `bkg.<id>.json` (3.4+), ordered by slot (business-local wall time). */
defineCollection({
  name: "bookings",
  match: k => { const m = new RegExp(`^bkg\\.${id}\\.json$`).exec(k); return m ? { id: m[1] } : null; },
  scanPrefix: () => "bkg.",
  globs: ["bkg.*.json"],
  fields: v => { const b = v as Stamped & { slot?: string }; return b?.slot ? { at: b.slot, status: b.status ?? null } : null; },
});
