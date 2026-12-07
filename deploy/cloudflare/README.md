# Your EdgePress site

This repository was created by the **Deploy to Cloudflare** button. It contains no application code: every build
downloads the latest EdgePress release, verifies its checksum and GitHub build attestation, and deploys it to your
Cloudflare account.

- **Updates:** the `EdgePress update` workflow checks daily and deploys new releases automatically, with a health
  check and automatic rollback. Disable that workflow to turn automatic updates off; run it to update now.
- **Your data** (pages, settings, media) lives in your Cloudflare D1 database and R2 bucket, never in this repository.
