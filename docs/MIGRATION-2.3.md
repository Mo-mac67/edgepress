# Upgrading from 2.2 to 2.3.0-rc.1

**Staging only.** This is a source candidate, not a verified production release.
Do not publish it until the release gates in TEST-REPORT.md have passed. These
instructions supersede older deployment and installer instructions where they conflict.

1. Stop writes to a staging copy. Back up the original JSON data and media
   privately, retain the original code and environment configuration, and test
   restore before attempting migration. Do not commit data, archives or secrets.
2. If any old backup was exposed, remove it and purge CDN caches. Review access
   logs, revoke sessions and rotate affected API keys, passwords and TOTP secrets.
3. Generate separate random secrets (repeat for each):
   `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
   Set `ADMIN_SECRET`, `SETUP_TOKEN` (for first setup), `EDGEPRESS_DATA_KEY`,
   `EDGEPRESS_BACKUP_SECRET`, `CRON_SECRET` and `EDGEPRESS_BACKUP_TOKEN` as needed.
   Keep data and backup keys stable, separate from the session signing key. For
   existing passwords, set `EDGEPRESS_LEGACY_ADMIN_SECRET` to the previous secret
   if it was custom; legacy hashes are upgraded on successful login. Old session
   cookies are rejected. Owner password changes require the current password;
   new passwords require at least 12 characters. Team accounts log in by label
   and password. Do not reuse old or public secrets for new keys.
4. Use Node 22 and `npm ci` inside `apps/web`. Run all release gates; the
   dependency lock was preserved because the registry was unavailable. Update and
   review it in a network-enabled environment before attempting production builds.
5. FS/SQLite/PostgreSQL/D1 are the intended atomic-storage targets. Existing KV
   reservations are readable but new reservation writes fail closed. For Cloudflare,
   create an isolated D1 database, use `apps/web/wrangler.d1.jsonc.example`, fill
   account-specific bindings and apply `apps/web/migrations` before deployment.
   Export through the owner backup and restore onto the new staging instance;
   copy media separately. Cross-adapter migration and D1 deployment are unverified.
   Do not switch adapters in place without migrating data. KV new installs require
   a provisioned `ADMIN_PASSWORD` (12+ characters) rather than interactive setup.
6. Update the actual Wrangler config to include `AUTH_RATE_LIMIT` and
   `PUBLIC_RATE_LIMIT` as in the templates; missing bindings fail closed for
   Cloudflare requests subject to rate limiting. Use private R2/S3 buckets.
   Set production secrets in the runtime, not merely in local build files.
   On self-hosted installations, configure a trusted proxy to overwrite client
   IP headers if enabling proxy trust. Use HTTPS; `EDGEPRESS_INSECURE_HTTP=1`
   is only for isolated local testing.
7. Configure exact outbound HTTPS hosts via `EDGEPRESS_OUTBOUND_HOSTS` where
   imports, webhooks or remote site management are required. Also restrict private
   network egress at the infrastructure level. Redirects are deliberately rejected.
   Custom scripts/raw HTML now pass through conservative sanitization; review pages
   that previously embedded scripts. Some formerly allowed staff actions now require
   owner access. Review team permissions in staging.
8. Replace scheduler URLs containing token/key parameters with Authorization:
   Bearer headers. Enable an external scheduler for backups and mail; there is no
   integrated scheduled handler in the OpenNext worker. The optional repository
   booking workflow expects `SITE_URL` and `CRON_SECRET` in GitHub Actions secrets.
   Configure `RESEND_API_KEY` and a verified sender. Never send real customer mail
   from staging. Booking reminders require a scheduler and are best-effort.
9. Set the booking business time zone and review all legacy bookings and service
   durations. The default is UTC; local wall-time/DST edge cases are not fully
   handled. Single business/resource only, not multi-staff scheduling.
10. Check owner/team login, TOTP, permissions, backup/restore, media, all CMS pages,
    public booking and simultaneous reservations, mail, and browser layouts on a
    disposable staging copy. Check original content that references bundled images.

## Rollback

Restore the pre-upgrade code, storage snapshot and compatible environment together
in an isolated maintenance window. The old version does not understand new hash,
session, encrypted document or booking formats. A code-only downgrade is unsafe.
Avoid returning a vulnerable 2.2 instance to public exposure. Protect or securely
remove plaintext exports; archive restores require the original encryption key.
