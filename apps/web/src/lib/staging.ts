/**
 * Staging copy (EDGEPRESS_STAGING=1, set by the toolkit's "Create a staging copy"): a private rehearsal site.
 * It is hidden from search engines and never contacts real people or services: no email, no payments,
 * no webhooks. Everything else works, including restore.
 */
export function isStaging(): boolean {
  return process.env.EDGEPRESS_STAGING === "1";
}
