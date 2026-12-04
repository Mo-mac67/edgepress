# Roadmap to 3.6 (working plan, private)

Goal: a safe CMS for small businesses: company and service sites, blogs, bookings with deposits, and migration
from WordPress, on a record-based data model with a safe publishing path. Full shop and marketplace: out of scope.

Release model: work continuously on `work/3.6` (private, no release); merge to `main` once at the end, after one
real-account test on a throwaway site.

## 3.2.2 safety
- [x] Toolkit: every operation bound to the site's account id + D1 UUID + bucket; discovery keyed by account+name
- [x] Deploy button: per-site rate-limit namespace ids
- [x] Starter templates create drafts; wizard copy matches
- [x] Template export: explicit allowlist of fields
- [x] MCP: plugin "skill" text treated as data, never instructions; server-side permission checks
- [x] Re-authentication (password, + TOTP if on) for content-type delete, domain connect/rollback, every restore
- [x] Toolkit 3.6.0: Assert-Site before remove/update/backup/domain

## 3.3 record data model
- [x] One document per record (entries, bookings, submissions, orders, leads) + `edgepress_records` index
      (D1/SQLite/PostgreSQL; documents stay the source of truth); cursor pagination, filters, sort
- [x] Automatic, resumable migration (cron every 15 min + Administration › Updates › Data); verify counts
      before an index is used; `.pre33/.pre34` rollback copies; "Prepare downgrade" writes old-format entries
- [x] Restore test on an empty site (SQLite) in the unit suite; restore resets the index and re-claims bookings

## 3.4 booking v2
- [x] No double booking: unique 5-minute claims (`edgepress_claims`), all-or-nothing, tested with parallel requests
- [x] Staff/resources with per-service eligibility, "anyone available"; business time zone + DST gaps (kept)
- [x] Stripe deposit: pending hold (40 min), signed checkout bound to the booking, webhook confirms, expiry frees
      the time, late payment after expiry goes to unmatched payments for review; reminders retry with backoff

## 3.5 publishing
- [x] "Require approval": members' edits to live pages/posts are staged, drafts can't be published by members
      (server-enforced in every write path); expiring private preview links (also for staged changes);
      owner Approvals queue; approve snapshots the live version; one-click "Undo last publish"
- [x] Staging: toolkit "Create a staging copy" (files copied, EDGEPRESS_STAGING=1: noindex, no email/payments/
      webhooks); multi-site console shows version, health and last backup

## 3.6 WordPress migration
- [x] Gutenberg core blocks -> native blocks (unsupported -> page kept as HTML + reported); classic content autop
- [x] ACF: custom post types -> content types with their ACF fields; Yoast description/keyword/noindex/OG image;
      featured images -> covers; drafts by default (replacing a live page is staged for approval); resumable
      batches; CSV report of everything skipped or simplified
