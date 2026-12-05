import "server-only";
import { readJsonDoc, writeJsonDoc } from "./storage";

/**
 * 4.0 business integrations the owner connects in Appointments › Settings: Google Business (Place ID for the review
 * link and map; optionally a Places API key to show the rating and recent Google reviews) and Twilio (text
 * messages). Kept in a private document (encrypted at rest); the admin only ever sees whether a key is set.
 */
export interface Integrations {
  google?: { placeId?: string; apiKey?: string };
  twilio?: { sid: string; token: string; from: string };
}
const KEY = "integrations.json";

export const getIntegrations = () => readJsonDoc<Integrations>(KEY, {});

const PLACE_ID = /^[A-Za-z0-9_-]{10,300}$/;
const GOOGLE_KEY = /^AIza[\w-]{30,60}$/;
const TWILIO_SID = /^AC[0-9a-f]{32}$/;
const TWILIO_TOKEN = /^[0-9a-f]{32}$/;
/** A phone number in international format, or a Messaging Service SID. */
const TWILIO_FROM = /^(\+[1-9]\d{6,14}|MG[0-9a-f]{32})$/;

/** Changes what is given (empty string removes it); refuses values that cannot be right. */
export async function saveIntegrations(input: { google?: { placeId?: string; apiKey?: string }; twilio?: { sid?: string; token?: string; from?: string } | null }): Promise<Integrations> {
  const cur = await getIntegrations();
  const next: Integrations = { ...cur };
  if (input.google) {
    const g = { ...(cur.google ?? {}) };
    if (input.google.placeId !== undefined) {
      const v = input.google.placeId.trim();
      if (v && !PLACE_ID.test(v)) throw new Error("That does not look like a Google Place ID (it starts with ChIJ…).");
      g.placeId = v || undefined;
    }
    if (input.google.apiKey !== undefined) {
      const v = input.google.apiKey.trim();
      if (v && !GOOGLE_KEY.test(v)) throw new Error("That does not look like a Google API key (it starts with AIza…).");
      g.apiKey = v || undefined;
    }
    next.google = g.placeId || g.apiKey ? g : undefined;
  }
  if (input.twilio === null) next.twilio = undefined;
  else if (input.twilio) {
    const sid = (input.twilio.sid ?? cur.twilio?.sid ?? "").trim();
    const token = (input.twilio.token || cur.twilio?.token || "").trim();
    const from = (input.twilio.from ?? cur.twilio?.from ?? "").trim().replace(/[\s()-]/g, "");
    if (!TWILIO_SID.test(sid)) throw new Error("The Twilio Account SID starts with AC and has 34 characters.");
    if (!TWILIO_TOKEN.test(token)) throw new Error("The Twilio Auth Token has 32 characters (letters a–f and digits).");
    if (!TWILIO_FROM.test(from)) throw new Error("The sender is a Twilio number in international format (+14165550123) or a Messaging Service SID (MG…).");
    next.twilio = { sid, token, from };
  }
  await writeJsonDoc(KEY, next);
  return next;
}

/** What the admin may see: never a key or a token. */
export function publicIntegrations(i: Integrations) {
  return {
    google: { placeId: i.google?.placeId ?? "", hasApiKey: !!i.google?.apiKey },
    twilio: i.twilio ? { connected: true, sid: `${i.twilio.sid.slice(0, 6)}…${i.twilio.sid.slice(-4)}`, from: i.twilio.from } : { connected: false },
  };
}

/** Google's "write a review" page for the business. */
export const googleReviewUrl = (placeId: string) => `https://search.google.com/local/writereview?placeid=${encodeURIComponent(placeId)}`;
