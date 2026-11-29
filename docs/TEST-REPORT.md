# EdgePress 2.4.0-rc.1 — validation report

**NOT APPROVED FOR PRODUCTION.** Complete source candidate, not a stable build. No live deployment, GitHub push or real mail/webhook was performed. The full report IDs are tracked in SECURITY-REMEDIATION.md. The previous release report is archived as TEST-REPORT-2.3.md.

## Executed
Node 22.16.0, global TypeScript, real source modules with Next/Cloudflare context stubs. Webhook delivery tested using mocked fetch (503 then 200). No external side effects.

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
(node:2266) ExperimentalWarning: SQLite is an experimental feature and might change at any time
(Use `node --trace-warnings ...` to show where the warning was created)
PASS SQLite booking: eight simultaneous requests yield one confirmation; duration/buffer/cancellation/blocked date
PASS atomic update does not lose concurrent increments on filesystem
PASS newsletter requires confirmation and token is one-use
PASS newsletter concurrent consent writes preserve all subscriptions
PASS API key has explicit scope and revocation is enforced
PASS registration uniqueness is atomic and registration does not issue session
PASS webhook signature binds time and delivery ID
PASS webhook queue retries and reports delivery
18 standalone checks passed (Next cookie/context stubs; not a production integration run).
346 TypeScript/TSX files; 0 syntax/transpilation errors
```

`node --check apps/web/scheduler/worker.mjs` succeeded. These results do not establish semantic TypeScript correctness, production security or complete integration behavior.

## Blockers and remaining work
`curl -I https://registry.npmjs.org/next` failed with DNS resolution error. No project npm install, dependency upgrade, fresh audit, full lint, semantic TypeScript, Vitest, production build, full HTTP integration, Docker, Windows CI, Cloudflare D1/Worker, PostgreSQL, or browser test was run. Existing vulnerable dependency resolutions are unchanged. Several source findings remain partial/open; see matrix. Admin and booking features inherited from 2.3, not the complete UI or multi-staff/CRM booking suite requested. No new visual redesign in this candidate except controls for scopes.

Release gates: resolve all high/critical advisories with regenerated lockfile, complete all open/partial findings, pass npm ci, audit, strict lint, typecheck, unit, standalone, production build, integration, all storage adapters, migration/rollback, scheduler, email and browser tests before issuing stable 2.4.0. Never treat the candidate as a stable release simply because it has a higher version number.
