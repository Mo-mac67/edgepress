# EdgePress 2.6 release candidate

Follow the 2.5 migration guide when upgrading from a legacy KV installation.
Verify the upgrade and data recovery against an isolated copy before deploying.

- HTML pages and raw HTML previews display in a sandbox with scripting
  disabled. Use source editing for custom HTML and block inline editing for
  blocks. Stored third-party tracker IDs no longer load executable tags.
- Grant Booking separately to staff who need it. Existing grants are read
  for legacy staff records, and new staff accounts start without grants.
  Changing staff requires a transactional document adapter.
- Stop 2.5 application writers before switching traffic. The newer inbox
  stores must not run alongside the old destructive compactor. Restore
  a matching pre-upgrade snapshot for a rollback and reconcile new entries.
- Provide a valid document encryption key. Keep the old key available
  while reading or exporting existing encrypted records for migration.
- Scheduled document archives now require POST. Update the separate scheduler
  or any custom clients before deploying. Web restore accepts up to 16 MiB.
  Keep media backups and encryption keys separately.
- Spreadsheet exports treat formula-like text as literal. Use JSON exports
  when the exact submitted value is needed.
- Verify permissions for every staff role after upgrading and exercise Stripe,
  Google sign-in and email using staging accounts.

[2.5 migration](MIGRATION-2.5.md) · [Scheduled backups](scheduled-backups.md)
