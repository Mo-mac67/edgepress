import "server-only";
import { atomicUpdate, readJsonDoc } from "@/lib/storage";

/* Paid Stripe sessions that could not be matched to an order on this site. Kept durably (encrypted) until the
   owner reviews them, so a paid customer is never silently lost. */
const KEY = "payments-unmatched.json";
export type UnmatchedPayment = { sessionId: string; amount: number | null; currency: string; email?: string; at: string; reviewedAt?: string; note?: string };

export async function recordUnmatched(p: Omit<UnmatchedPayment, "at">): Promise<void> {
  await atomicUpdate<UnmatchedPayment[], null>(KEY, [], (list) => ({
    next: list.some((x) => x.sessionId === p.sessionId) ? list : [{ ...p, at: new Date().toISOString() }, ...list].slice(0, 500),
    result: null,
  }));
}
export const listUnmatched = () => readJsonDoc<UnmatchedPayment[]>(KEY, []);
export async function reviewUnmatched(sessionId: string, note: string): Promise<boolean> {
  return atomicUpdate<UnmatchedPayment[], boolean>(KEY, [], (list) => {
    const hit = list.some((x) => x.sessionId === sessionId);
    return { next: list.map((x) => (x.sessionId === sessionId ? { ...x, reviewedAt: new Date().toISOString(), note: note.slice(0, 300) } : x)), result: hit };
  });
}
