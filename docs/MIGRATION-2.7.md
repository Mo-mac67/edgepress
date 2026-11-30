# Upgrading to 2.7

Back up first (Admin -> Backup -> "Full backup (encrypted)"), then deploy 2.7. No manual data migration is needed.

## Behaviour changes to check

| Area | What changes | What to do |
|---|---|---|
| Passwords | Hashes are upgraded on each user's next sign-in. | Nothing. |
| Backups | The normal download now redacts secrets. Restoring it keeps the target site's existing secrets. | Use "full backup" (`?full=1`) when moving to a new server; keep the secret that encrypted it. |
| Custom code | Header/footer/body code saved by the owner now runs as written (e.g. analytics). Code that was not saved by the owner in 2.7 is sanitized. | Open Settings and Theme once and press Save so your existing snippets are signed. |
| Webhooks | `x-edgepress-signature` uses the 2.5+ scheme (`HMAC(timestamp.id.body)`). A body-only `x-edgepress-signature-legacy` is also sent. | Move receivers to the current header; the legacy header will be removed in 3.0. |
| Rate limits (Docker/Node) | Without `EDGEPRESS_TRUST_PROXY`, limits use per-browser fingerprints and a per-device login cookie. | Behind a reverse proxy that sets `X-Real-IP`, set `EDGEPRESS_TRUST_PROXY=1` (or use `docker compose --profile proxy`). |
| Outbound requests | Unchanged: blocked unless listed. Errors now name `EDGEPRESS_OUTBOUND_HOSTS`. | List the hosts your imports, webhooks and integrations need. |

## Rotating secrets

1. Set `EDGEPRESS_PREVIOUS_ADMIN_SECRET` to the current `ADMIN_SECRET`, then set a new `ADMIN_SECRET`.
2. Everything written before keeps working (documents, archives, pending Stripe checkouts, unsubscribe links). New writes use the new key.
3. For data keys use `EDGEPRESS_DATA_KEYS="new,old"`: the first key encrypts, all keys decrypt.

## Lost authenticator or password

Set `EDGEPRESS_RESET_TOKEN` (32+ random characters) on the server, then:

```
curl -X POST https://your-site/api/emergency-reset -H "Authorization: Bearer $EDGEPRESS_RESET_TOKEN" -d '{"action":"disable-2fa"}'
curl -X POST https://your-site/api/emergency-reset -H "Authorization: Bearer $EDGEPRESS_RESET_TOKEN" -d '{"action":"set-password","password":"a new password, 12+ characters"}'
```

Remove the variable afterwards. Every use is written to the audit log and signs out all sessions.

## Moving from KV to D1

```
cd apps/web
npm run migrate:kv-to-d1 -- --namespace-id <KV_ID> --dry-run
npm run migrate:kv-to-d1 -- --namespace-id <KV_ID>
```

Then deploy with `EDGEPRESS_STORAGE=d1`. The KV namespace is never modified; delete it only after checking the site. D1 gives atomic writes, full 2FA replay protection and booking.
