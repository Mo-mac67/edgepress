# Scheduled backups (2.3 candidate)

Use an external scheduler; the generated OpenNext worker does not implement
`scheduled`. Configure a long random `EDGEPRESS_BACKUP_TOKEN` and preserve the
original `EDGEPRESS_BACKUP_SECRET` (or `ADMIN_SECRET`) securely outside the repo.

```sh
curl -X POST --fail-with-body --max-time 120 \
  -H "Authorization: Bearer $EDGEPRESS_BACKUP_TOKEN" \
  "$SITE_URL/api/admin/backup?archive=1"
```

The endpoint writes a randomly named authenticated encrypted archive under
`backups/`. The scheduler receives metadata only, not the plaintext backup.
Query-string credentials are no longer accepted. The bucket must be private;
remove legacy public archives and purge any cached copies. The archive includes
JSON documents, not media objects. Back up media separately. Download the archive
through authenticated storage tooling, not `/api/media`. Restore via the owner
panel with the original archive key configured. Plaintext owner exports are
sensitive and should be encrypted and stored off-site. Test restore on an isolated
instance before relying on backups. See [migration](MIGRATION-2.3.md).
