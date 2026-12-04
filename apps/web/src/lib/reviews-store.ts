import "server-only";
import { randomUUID } from "node:crypto";
import { appendLogItem, readAppendLog, updateAppendLogItem } from "./append-log";
import { getBooking, isValidReviewToken } from "./booking-store";
import { serial } from "./serial";

/**
 * 4.0 customer reviews. Only a customer with a completed appointment can write one (the private link in the
 * thank-you email), once per appointment. Nothing is public until the owner approves it; the Testimonials block
 * can then show approved reviews (marked as verified visits). The owner cannot write or edit a review's words.
 */
export interface Review {
  id: string;
  bookingId: string;
  /** As the customer chose to show it (first name and initial by default). */
  name: string;
  rating: number;
  text: string;
  locale: string;
  status: "pending" | "approved" | "hidden";
  createdAt: string;
  decidedAt?: string;
  service?: string;
  /** The day of the visit (YYYY-MM-DD). */
  visit?: string;
}

const KEY = "reviews.json";
const ITEM_PREFIX = "review-item-";

export async function getReviews(): Promise<Review[]> {
  return [...(await readAppendLog<Review>(KEY, ITEM_PREFIX))].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getApprovedReviews(opts: { limit?: number; minRating?: number } = {}): Promise<Review[]> {
  return (await getReviews()).filter((r) => r.status === "approved" && r.rating >= (opts.minRating ?? 1)).slice(0, Math.min(50, opts.limit ?? 6));
}

/** "Sara K." from "Sara Kamali": what is shown unless the customer writes something else. */
export const shortName = (full: string) => {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.` : parts[0] ?? "";
};

export type ReviewInvite = { ok: true; name: string; service?: string; visit: string; reviewed: boolean } | { error: string };

/** Whether this link may be used to write a review (the page shows the form, or why not). */
export async function reviewInvite(bookingId: string, token: unknown): Promise<ReviewInvite> {
  if (!isValidReviewToken(bookingId, token)) return { error: "invalid" };
  const b = await getBooking(bookingId);
  if (!b || b.status !== "completed") return { error: "invalid" };
  const reviewed = (await getReviews()).some((r) => r.bookingId === bookingId);
  return { ok: true, name: shortName(b.name), service: b.service, visit: b.slot.slice(0, 10), reviewed };
}

export async function addReview(input: { bookingId: string; token: unknown; name: unknown; rating: unknown; text: unknown; consent: unknown; locale?: string }): Promise<Review | { error: string; status?: number }> {
  const rating = Number(input.rating);
  const text = String(input.text ?? "").trim().slice(0, 1500);
  const name = String(input.name ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return { error: "Choose a rating from 1 to 5 stars", status: 422 };
  if (text.length < 3) return { error: "Write a few words about your visit", status: 422 };
  if (name.length < 1) return { error: "Enter the name to show", status: 422 };
  if (input.consent !== true) return { error: "Please agree to your review being shown on the website", status: 422 };
  return serial(`review:${input.bookingId}`, async () => {
    const invite = await reviewInvite(input.bookingId, input.token);
    if ("error" in invite) return { error: "This link is not valid", status: 403 };
    if (invite.reviewed) return { error: "This visit already has a review. Thank you!", status: 409 };
    const r: Review = {
      id: randomUUID(), bookingId: input.bookingId, name, rating, text, locale: /^[a-z]{2}$/.test(String(input.locale)) ? String(input.locale) : "en",
      status: "pending", createdAt: new Date().toISOString(), ...(invite.service ? { service: invite.service } : {}), visit: invite.visit,
    };
    await appendLogItem(ITEM_PREFIX, r.id, r);
    return r;
  });
}

export async function setReviewStatus(id: string, status: Review["status"]): Promise<boolean> {
  return !!(await updateAppendLogItem<Review>(KEY, ITEM_PREFIX, id, (r) => ({ ...r, status, decidedAt: new Date().toISOString() })));
}

export async function deleteReview(id: string): Promise<boolean> {
  return !!(await updateAppendLogItem<Review>(KEY, ITEM_PREFIX, id, () => null));
}

/** Average and count of approved reviews (for the admin and the Testimonials block). */
export async function reviewSummary(): Promise<{ count: number; average: number }> {
  const approved = (await getReviews()).filter((r) => r.status === "approved");
  return { count: approved.length, average: approved.length ? Math.round((approved.reduce((n, r) => n + r.rating, 0) / approved.length) * 10) / 10 : 0 };
}
