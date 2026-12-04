# Cloudflare staging (CI)

From 4.0, every build of a `staging/*` branch and every release build is also deployed to **real Cloudflare** and
tested there, after the local Workers runtime test (workerd). This catches what only the real platform does
(compatibility dates, fetch rules, D1 and R2 limits), as with the redirect bug fixed in 3.8.4.

What it deploys and tests (`apps/web/scripts/cf-staging.mjs`):

- A Worker of its own, **`edgepress-ci-staging`**, on your `workers.dev` address only (no routes, no custom domain),
  with its own D1 database `edgepress-ci-staging` (recreated on every run, so each run is a fresh install) and R2
  bucket `edgepress-ci-staging-media`. Nothing else in the account is read or changed.
- The staging lock is on: visitors get "Private staging site". No scheduled jobs run.
- Checks: setup, owner sign-in, the staging lock, a page saved in D1 and rendered, a file stored in R2, an
  outbound request to an approved site (redirects followed safely), a synced section, and the error log.

## Turning it on

Until both repository secrets exist, the step only prints a notice and passes.

1. Cloudflare dashboard → My Profile → API Tokens → **Create Token** → **Create Custom Token**.
2. Permissions (this account only):
   - Account › **Workers Scripts** › Edit
   - Account › **D1** › Edit
   - Account › **Workers R2 Storage** › Edit
   - Account › **Account Settings** › Read
3. **TTL**: set an end date. A short one (for example 24 hours) is safest; the step skips again once it expires.
4. In GitHub, the development repository → Settings → Secrets and variables → Actions → New repository secret:
   `CLOUDFLARE_API_TOKEN` (the token) and `CLOUDFLARE_ACCOUNT_ID` (Workers & Pages → Account ID).

To remove everything it made: delete the `edgepress-ci-staging` Worker, the `edgepress-ci-staging` D1 database
and the `edgepress-ci-staging-media` bucket, and the two secrets.
