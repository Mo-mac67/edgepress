# 2.3 candidate — remediation against the supplied review

Status describes source changes, not independent security certification. A
partial item remains a release risk. See TEST-REPORT.md for actual executed checks.

| ID | Implementation and residual risk | Status |
|---|---|---|
| S1 | Media prefix restrictions; randomized encrypted archives. Old public objects/CDN caches need removal; bucket ACL needs verification. | Implemented, integration pending |
| S2 | HMAC signed expiring sessions; no password hash in cookie; legacy cookie rejected. | Standalone tested |
| S3 | PBKDF2 salt and 600k rounds, lazy legacy upgrade, runtime secret guard, installer secrets. Provisioning/deployment pending. | Standalone tested in part |
| S4 | Magic-byte checks, attachment and private form upload serving. | Standalone tested in part |
| S5 | Upload type allowlist and signature checks, sandbox/nosniff. | Standalone tested in part |
| S6 | API-side tab gates/default-deny; owner-only sensitive features. Full route-by-route and role matrix integration audit pending. | Partial |
| S7 | Conservative HTML allowlist and base/object restrictions; no mature parser review or strict nonce CSP. Custom HTML compatibility must be tested. | Partial |
| S8 | Bounded local limiter, explicit proxy trust, native Cloudflare limiter bindings and fail-closed behavior. Not globally distributed outside Cloudflare; deployment untested. | Partial |
| S9 | Setup token and atomic first setup; provisioned password required for KV. | Standalone tested |
| S10 | Backup bearer only, archive-only headless scope, constant-time digest comparison. | Implemented, integration pending |
| S11 | Explicit outbound HTTPS host allowlist, no redirects, time/size caps. DNS rebinding/network egress and remaining fetch paths not exhaustively tested. | Partial |
| S12 | AES-GCM on writes for selected sensitive documents; encrypted archives. Existing plaintext persists until rewritten; complete inventory/key rotation/migration pending. | Partial |
| S13 | Constant-time TOTP comparison and replay markers on atomic adapters. KV consistency and recovery codes unresolved. | Partial |
| S14 | Bearer, throttling and restrictions on especially sensitive MCP methods. Granular scoped tokens not implemented. | Partial |
| S15 | Remove query credentials and per-call key-array write; granular scopes and revoke consistency remain. | Partial |
| S16 | Cron bearer-only and timing-safe comparison; scheduler callers must migrate. | Implemented, integration pending |
| S17 | Expiring signed sessions, secure production cookies, current owner password, 12-character minimum, distinct team identities. | Standalone tested in part |
| S18 | Escape less-than in JSON-LD serialization. | Standalone tested |
| S19 | Outbound URL restrictions; timestamped signing, delivery retries and durable reporting not completed. | Partial |
| S20 | No full newsletter consent/double opt-in flow. | Open |
| S21 | Registration enumeration behavior not independently remediated and tested. | Open |
| S22 | Random form upload keys, private attachments and shorter cache duration. CDN purge and streaming not implemented. | Partial |
| S23 | OAuth state binding, email verification and configurable admin redirect. OAuth flow not integration-tested. | Partial |
| A1 | Atomic counters/events where supported, avoid default public analytics KV writes. Full scalable analytics design not implemented. | Partial |
| A2 | Native limiter and KV analytics default protection. Other quota exhaustion paths remain. | Partial |
| A3 | CAS adapters and atomic setup/booking/selected writes; other document stores still use read-modify-write. | Partial |
| A4 | Transactional storage available; existing KV retains eventual consistency. | Partial |
| A5 | Reduced upload size; media buffering and Range performance remain. | Partial |
| A6 | External scheduler documented; optional booking workflow. Native scheduled Worker still absent. | Partial |
| A7 | Clamp limit, offset and total. Storage-level pagination, filtering and sorting remain. | Partial |
| A8 | README qualifies free-tier claim. Provider costs and quotas still need detailed deployment validation. | Partial |
| D1 | Existing Next version retained: registry inaccessible; reported advisories not resolved or independently verified. | Open / release blocker |
| D2 | Existing lock retained; fresh audit/patches blocked by network. | Open / release blocker |
| D3 | Non-root Docker, health check, reduced runtime dev deps, loopback mapping. Docker build untested. | Partial |
| D4 | Permissions, concurrency, audit gates and aligned actions. Full adapter/Windows CI matrix not completed. | Partial |
| D5 | Release-tag installer, Node 22 and generated local secrets. Tag not published; full CLI/install tests pending. | Partial |
| D6 | Remove Google font download dependency; system fallbacks. Production build not run. | Implemented, build pending |
| D7 | Node engine metadata added. | Implemented |
| Q1 | Strict lint script included; original warnings not fully removed; lint not run. | Open |
| Q2 | Preserve original assets deliberately to avoid breaking live content references. Asset audit/migration pending. | Open |
| Q3 | Hardcoded personal dev origin removed. | Implemented |
| Q4 | Original internal/prototype documents retained; publisher should review before public push. | Open |
| Q5 | Version metadata and basic repository hygiene updated. Not all requested community templates added. | Partial |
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
