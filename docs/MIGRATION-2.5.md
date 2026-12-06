# EdgePress 2.5 migration

1. Verify the exact version and settings of the instance being upgraded. The
   repository default branch does not identify the deployed version.
2. Export documents and back up media separately. Preserve the old deployment
   and its encryption keys. Check that the backup can be restored in an
   isolated environment before moving traffic.
3. For Cloudflare, provision D1 and apply the migrations. Import the copy of
   the old KV data into the new database before switching the binding.
   Upgrade existing installations on an isolated copy first. Existing KV
   bindings do not support atomic changes required by accounts, orders, and
   other features.
4. Set your own site URL and secrets. Do not copy credentials, bindings, or
   resource identifiers from a different installation.
5. Run your own Stripe test-mode, Google OAuth, and email delivery checks with
   test accounts. Verify authorization and scheduled jobs before enabling live
   credentials or moving production traffic.

Previously bundled demonstration media is no longer part of the distribution.
If site content references a removed static asset, move that asset to your own
media storage and update the reference before upgrading.

To roll back, direct traffic to the previous deployment and use its matching
data snapshot. Preserve records written after cutover before restoring an
older database.

For Stripe, configure the signing secret and subscribe the webhook to both
checkout.session.completed and checkout.session.async_payment_succeeded.
Sessions created before this upgrade should be reconciled separately. Complete
an end-to-end payment in Stripe test mode before enabling live payments.
