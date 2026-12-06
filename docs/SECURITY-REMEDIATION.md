# 2.4.0-rc.1 — remediation against the supplied Claude review

**NOT production approved.** Status describes source changes, not independent security certification. Prior 2.3 checks are repeated in the 2.4 standalone run; no full HTTP, deployment or audit verification. A
partial item remains a release risk. See TEST-REPORT.md for actual executed checks.

| ID | Implementation and residual risk | Status |
|---|---|---|
| S1 | Media prefix restrictions; randomized encrypted archives. Old public objects/CDN caches need removal; bucket ACL needs verification. | Implemented, integration pending |
| S2 | HMAC signed expiring sessions; no password hash in cookie; legacy cookie rejected. | Standalone tested |
| S3 | PBKDF2 salt and 600k rounds, lazy legacy upgrade, runtime secret guard, installer secrets. Provisioning/deployment pending. | Standalone tested in part |
| S4 | Magic-byte checks, attachment and private form upload serving. | Standalone tested in part |
| S5 | Upload type allowlist and signature checks, sandbox/nosniff. | Standalone tested in part |
| S6 | API-side gates inherited; no exhaustive HTTP role matrix. | Partial |
| S7 | Conservative HTML allowlist inherited; mature parser review and strict CSP not completed. | Partial |
| S8 | Bounded limiter and native bindings inherited; multi-instance and quota tests pending. | Partial |
| S9 | Setup token and atomic first setup; provisioned password required for KV. | Standalone tested |
| S10 | Backup bearer only, archive-only headless scope, constant-time digest comparison. | Implemented, integration pending |
| S11 | Outbound host restrictions strengthened, private suffixes denied and timeout honored. DNS rebinding and egress control still open. | Partial |
| S12 | Encrypted consent, API key and webhook delivery documents added. Existing plaintext migration and rotation remain open. | Partial |
| S13 | Replay protection on atomic adapters; KV verification fails closed and enabling on explicit KV disallowed. Recovery codes not implemented. | Partial |
| S14 | Explicit read/draft MCP modes, default read, publish/lead tools excluded; translation limited to drafts. Single token, no multi-token scopes, no HTTP validation. | Partial |
| S15 | Scoped bearer keys, atomic create/revoke, legacy unscoped keys rejected, nontransactional KV verification rejected. Standalone scope/revoke test passed. | Implemented in source; HTTP validation pending |
| S16 | Cron bearer-only and timing-safe comparison; scheduler callers must migrate. | Implemented, integration pending |
| S17 | Expiring signed sessions, secure production cookies, current owner password, 12-character minimum, distinct team identities. | Standalone tested in part |
| S18 | Escape less-than in JSON-LD serialization. | Standalone tested |
| S19 | Timestamp and stable delivery ID included in HMAC; atomic leased retry queue, bounded attempts and owner delivery status endpoint. Mocked retry test passed. Receiver must reject replay and deduplicate; not exactly-once delivery. | Implemented in source; live validation pending |
| S20 | Double opt-in with expiring hashed one-use tokens and confirmation POST; only confirmed recipients; full HMAC unsubscribe and sender address configuration. Legacy subscribers excluded pending documented re-consent; actual email delivery untested. | Implemented in source; live validation pending |
| S21 | Registration route uses same 202 response for new and existing valid accounts; no session from registration, atomic uniqueness, login separately. Timing and full HTTP behavior not verified. | Implemented in source; HTTP validation pending |
| S22 | No-store media responses and invalid Range rejected; existing caches must be purged manually. Streaming absent. | Partial |
| S23 | OAuth state binding, email verification and configurable admin redirect. OAuth flow not integration-tested. | Partial |
| A1 | Atomic counters/events where supported, avoid default public analytics KV writes. Full scalable analytics design not implemented. | Partial |
| A2 | Native limiter and KV analytics default protection. Other quota exhaustion paths remain. | Partial |
| A3 | Atomic newsletter, API key, webhook queue/config, registration and selected auth mutations added; remaining stores not migrated. | Partial |
| A4 | Transactional storage available; existing KV retains eventual consistency. | Partial |
| A5 | Reduced upload size; media buffering and Range performance remain. | Partial |
| A6 | Optional separately deployed Cloudflare scheduled Worker with booking/webhook/followup/digest and backup calls. Not deployed or automatically installed. | Partial |
| A7 | Bounded offset, slug filter and created/updated date sorting; still loads all entries. | Partial |
| A8 | README qualifies free-tier claim. Provider costs and quotas still need detailed deployment validation. | Partial |
| D1 | Registry DNS unavailable; original Next version retained and advisory remediation not verified. | Open / release blocker |
| D2 | Original dependency resolutions retained; audit blocked. | Open / release blocker |
| D3 | Non-root Docker, health check, reduced runtime dev deps, loopback mapping. Docker build untested. | Partial |
| D4 | Strict lint, build gate, Windows/Linux quality matrix added. All-adapter integration remains unverified. | Partial |
| D5 | Release-tag installer, Node 22 and generated local secrets. Tag not published; full CLI/install tests pending. | Partial |
| D6 | Remove Google font download dependency; system fallbacks. Production build not run. | Implemented, build pending |
| D7 | Node engine metadata added. | Implemented |
| Q1 | Strict gate added; all original warnings not resolved or checked. | Open |
| Q2 | Preserve original assets deliberately to avoid breaking live content references. Asset audit/migration pending. | Open |
| Q3 | Hardcoded personal dev origin removed. | Implemented |
| Q4 | Four specified internal/prototype docs removed from candidate; source archive retained externally. Deployment link updated. | Implemented in source |
| Q5 | Version metadata and bug-report template added; remaining community templates incomplete. | Partial |
| Q6 | Locale identifier handling improved. Full translated admin and RTL not implemented. | Partial |

## Product work beyond the review

Admin workspace: grouped navigation, search shortcut, collapsible sidebar,
light/dark treatment and separate appointments view. This is not a complete
component-level redesign or UiPress parity; browser, mobile, accessibility and
RTL review remain. Existing CMS functionality retained where possible, but not
fully regression-tested.

Appointments: single resource, services/duration/price metadata, blocked days,
buffer, calendar and list view, status changes, atomic reservation checks,
confirmation/reminder/completion email processing. FS and SQLite concurrency
checks passed. D1 and PostgreSQL not exercised. Still missing: multi-staff,
multiple locations, customer self-service cancellation/rescheduling, deposits,
waiting lists, coupons, recurring bookings, reliable outbox/retry, complete DST
handling, calendar sync, and comprehensive CRM/reporting. Do not market as a
complete commercial booking suite yet.
