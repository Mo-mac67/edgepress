import "server-only";
import { getIntegrations, googleReviewUrl } from "./integrations";
import { readJsonDoc, writeJsonDoc } from "./storage";

/**
 * 4.0 the business's Google rating and recent reviews (Places API, the owner's key), for the Google reviews block.
 * Asked at most once a day (the answer is kept for 24 hours), always shown credited to Google with links to the
 * authors and the Google Maps page, never edited.
 */
export interface GooglePlace {
  placeId: string;
  name?: string;
  rating?: number;
  count?: number;
  mapsUri?: string;
  reviewUrl: string;
  reviews: { author: string; authorUri?: string; rating: number; when?: string; text: string }[];
  fetchedAt: string;
}
const CACHE_KEY = "google-place-cache.json";
const DAY = 24 * 3600_000;

type PlacesReply = {
  displayName?: { text?: string }; rating?: number; userRatingCount?: number; googleMapsUri?: string;
  reviews?: { rating?: number; relativePublishTimeDescription?: string; text?: { text?: string }; originalText?: { text?: string }; authorAttribution?: { displayName?: string; uri?: string } }[];
};

/** The place's rating and reviews, or only the review link (no key, or Google did not answer). */
export async function googlePlace(): Promise<GooglePlace | null> {
  const g = (await getIntegrations().catch(() => ({ google: undefined }))).google;
  if (!g?.placeId) return null;
  const base: GooglePlace = { placeId: g.placeId, reviewUrl: googleReviewUrl(g.placeId), reviews: [], fetchedAt: new Date(0).toISOString() };
  if (!g.apiKey) return base;
  const cached = await readJsonDoc<GooglePlace | null>(CACHE_KEY, null);
  if (cached?.placeId === g.placeId && Date.now() - Date.parse(cached.fetchedAt) < DAY) return cached;
  try {
    const res = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(g.placeId)}`, {
      headers: { "X-Goog-Api-Key": g.apiKey, "X-Goog-FieldMask": "displayName,rating,userRatingCount,googleMapsUri,reviews" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return cached?.placeId === g.placeId ? cached : base;
    const d = (await res.json()) as PlacesReply;
    const place: GooglePlace = {
      ...base, name: d.displayName?.text, rating: d.rating, count: d.userRatingCount, mapsUri: d.googleMapsUri,
      reviews: (d.reviews ?? []).map((r) => ({ author: r.authorAttribution?.displayName ?? "Google user", authorUri: r.authorAttribution?.uri, rating: Number(r.rating ?? 0), when: r.relativePublishTimeDescription, text: (r.originalText?.text ?? r.text?.text ?? "").slice(0, 1200) })).filter((r) => r.text),
      fetchedAt: new Date().toISOString(),
    };
    await writeJsonDoc(CACHE_KEY, place);
    return place;
  } catch {
    return cached?.placeId === g.placeId ? cached : base;
  }
}
