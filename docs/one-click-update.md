# Update from the admin (one-click update)

From 4.0, a site installed with the EdgePress toolkit can install a new release from its own admin:
**Administration › Updates › Update from here**. (Sites made with the Deploy button keep updating themselves from
their GitHub repository; sites elsewhere update with the toolkit.)

## What you need

A Cloudflare API token for this update only:

1. Cloudflare dashboard → **My Profile → API Tokens → Create Token → Create Custom Token**.
2. Permissions, for the account the site runs in:
   - Account › **Workers Scripts** › Edit
   - Account › **D1** › Edit (4.1: needed to put the database back after an update; reading the bookmark needs Read)
   - Account › **Account Settings** › Read
3. **TTL**: an end date a few hours away. The site never saves the token: it is sent with each step of this update
   and forgotten. Paste it into the page, choose **Update to …**, and keep the page open (about a minute).

## What happens

1. The site checks the token and finds its own Worker: since 4.1, in the account whose deployment is **the version
   answering this request** (the Worker's version metadata), never just the first account with a Worker of that
   name; if the token reaches two accounts and the site cannot tell, it refuses. It reads the release's
   `edgepress-update.json` from GitHub and **checks its build attestation itself** (4.1, `lib/sigstore-verify.ts`):
   the signing certificate chains to Sigstore's Fulcio (trust root in `lib/sigstore-trust.ts`), was issued to GitHub
   Actions for `.github/workflows/release.yml` of the update repository, signed this exact statement, and Rekor
   promised to log it while the certificate was valid; the statement names the file's sha256. Anything else stops
   the update. A D1 Time Travel bookmark of the database as it is now is recorded (shown under **Recent updates**).
2. Your browser downloads the update package through the site and checks every file against the attested
   checksums. (The browser does the heavy work: a Worker on the free plan has 10 ms of CPU per request.)
3. New static files are uploaded to Cloudflare (only the ones Cloudflare does not already have).
4. The release's database migrations are applied through the site's own database binding and recorded in
   `d1_migrations`, as `wrangler d1 migrations apply` does. Migrations only add tables, columns and indexes, so the
   running version keeps working.
5. The new version is uploaded with **the same bindings and secrets as the current one** (nothing is re-entered).
6. It is deployed at **0 %**: visitors still get the current version. The page then checks the new version directly
   (Cloudflare's version override header): `/api/health` must answer with the new release and the version's id,
   and the home page must load.
7. Only then does it go to 100 %, and the page waits until the site answers with the new version. If any check
   fails, the previous version is put back at 100 % at once. If Cloudflare refuses that too, the update is marked
   **Failed** and the page says so, with what to do in the dashboard (it never claims the previous version serves).

**Undo the last update** (same page, needs a token again) puts the previous version back for everyone. Your content
is not changed by an update or an undo. After a stop or an undo, **Put the database back** returns the database to
the bookmark (it asks first and says since when everything is discarded).

## If you need the database as it was

Migrations are additive, so undoing an update does not need the database to change. If you ever want the database
exactly as it was before an update, restore the bookmark shown under **Recent updates**:

```
npx wrangler d1 time-travel restore <your-database-name> --bookmark=<bookmark>
```

(or in the dashboard: Storage & Databases › D1 › your database › Time Travel). This replaces everything written
since: content edits, bookings and messages made after the update are lost.

## Checks before release

4.1: besides the tests below, every release is rehearsed on a **test Cloudflare account** by the *Cloud rehearsal*
workflow (`scripts/cloud-rehearsal.mjs`): the official 4.0.0 is installed with data and upgraded to the new build,
backups are restored, the services are used in test mode, and this update from the admin runs from the build to
the newest published release, with Undo and the database put back.

### Simulated checks

The whole flow runs in CI on the Workers runtime (`scripts/workerd-smoke.mjs`) against a stand-in for GitHub and the
Cloudflare API (`scripts/update-mock.mjs`): wrong tokens, a package without an attestation, files that do not match,
a new version that fails its check (it never reaches visitors), undo, and migrations applied once. The parts that
only Cloudflare itself can confirm (asset upload sessions, version upload with inherited bindings, 0 % deployments
and version overrides) are to be verified on a real account, from one release candidate to the next on a test site.
**4.0.0 and 4.1.0 were released before that check ran on a real account** (4.1.0 ships the rehearsal that does
it): until it has passed, the toolkit's *Update a site* stays the reference way to update, and a failed update from
the admin leaves the current version serving (it never reaches visitors before its own check passes).
