# EdgePress 2.3.0-rc.1 — validation report

**Release decision: NOT APPROVED for production.** The archive contains the
whole modified source tree, not a patch or a production build. No GitHub push,
release tag, live deployment or real customer email was performed.

## Executed in the editing environment

Node v22.16.0; global TypeScript compiler used without installing project dependencies.


```text
PASS backup paths and private uploads are classified correctly
PASS HTML disguised as image is rejected; known signatures accepted
PASS sanitizer reconstructs safe markup and removes executable attributes
PASS encrypted archive authenticates data and rejects modified ciphertext
PASS signed JSON-LD escapes a closing script tag
PASS setup rejects short passwords and permits only one owner
PASS legacy SHA256 owner hash migrates on successful sign-in; old cookies are rejected
PASS tampered session and epoch-revoked session are rejected
PASS team users sharing a password have distinct identities; access defaults to deny
PASS filesystem booking: eight simultaneous requests yield one confirmation; duration/buffer/cancellation/blocked date
(node:1474) ExperimentalWarning: SQLite is an experimental feature and might change at any time
(Use `node --trace-warnings ...` to show where the warning was created)
PASS SQLite booking: eight simultaneous requests yield one confirmation; duration/buffer/cancellation/blocked date
PASS atomic update does not lose concurrent increments on filesystem
12 standalone checks passed (Next cookie/context stubs; not a production integration run).
344 TypeScript/TSX files transpiled; 0 syntax/transpilation errors. Not a semantic typecheck.
```

Reproduce after installing dependencies:

```sh
cd apps/web
npm run test:standalone
```

The standalone checks load source modules and stub framework cookie/context
APIs; they do not validate full HTTP routes, production runtime, all roles, actual
browser behavior, Cloudflare or external services. Transpilation does not check
TypeScript type compatibility. SQLite emitted Node's experimental API warning.

## Blocked or not run

`npm ci` could not complete because registry.npmjs.org did not resolve in this
environment. The project dependency versions and resolved lock entries were
retained; metadata version changed only. No fresh npm audit, full TypeScript
check, ESLint, original Vitest suite, production build, 112-check integration
suite, Docker build, Cloudflare deployment, PostgreSQL/D1 validation, browser
accessibility/mobile/RTL testing or actual Resend delivery was completed. The
original review's test results must not be interpreted as results for 2.3.

## Required release gates (network-enabled staging)

1. Review package advisories, update affected packages and regenerate the lock
   using a trusted registry. Review Next/OpenNext compatibility. Run `npm ci`
   and `npm run audit:release`; do not release with unresolved high/critical risks.
2. With isolated secrets and a test storage directory: run `npm run typecheck`,
   `npm run lint:strict`, `npm test`, `npm run test:standalone`, `npm run build`,
   and `npm run test:integration`. Fix all failures before proceeding.
3. Exercise real authentication/authorization, including every admin API and
   member role, setup, password changes, OAuth, TOTP, revoked sessions and direct
   access to media/backups. Complete the open items in SECURITY-REMEDIATION.md.
4. Test restore/migration from 2.2 and concurrency on every supported adapter;
   validate D1 migrations and native rate limiting in a Cloudflare staging Worker.
5. Build/run Docker, test health/readiness and graceful shutdown, and validate
   Windows and installer/tag packaging. Verify no secrets or private assets are
   committed and that backup/media storage is private.
6. Browser-based admin and public site review, keyboard/a11y, mobile, RTL, full
   CMS regression, and booking/email workflows (including DST, duplicates and
   failures). Test with a mail sandbox, not production customers.
7. Complete the missing product scope (see matrix) before advertising 2.3 as a
   complete commercial appointment suite. Publish the stable tag only after all
   applicable gates have passed; never simply rename this candidate as stable.
