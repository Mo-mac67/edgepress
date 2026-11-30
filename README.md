<div align="center">

# EdgePress

**The AI-native CMS that runs on Cloudflare's free tier.**
Website, blog, leads, bookings and an AI site builder: one app, no server to rent, installed with one click.

[![Release](https://img.shields.io/github/v/release/Mo-mac67/edgepress?label=release&color=f38020)](https://github.com/Mo-mac67/edgepress/releases/latest)
[![CI](https://github.com/Mo-mac67/edgepress/actions/workflows/ci.yml/badge.svg)](https://github.com/Mo-mac67/edgepress/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Runs on Cloudflare Workers](https://img.shields.io/badge/runs%20on-Cloudflare%20Workers-f38020?logo=cloudflare&logoColor=white)](https://workers.cloudflare.com)

[Install](#install-in-one-click) · [Why EdgePress](#why-edgepress) · [Features](#features) · [Screenshots](#screenshots) · [Quality](#quality-and-tests) · [Website](https://mo-mac67.github.io/edgepress/) · [Changelog](CHANGELOG.md)

<img src="docs/images/site.jpg" alt="A site built with EdgePress (Studio starter design)" width="860">

</div>

## Install in one click

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Mo-mac67/edgepress/tree/main/deploy/cloudflare)

You need a free Cloudflare account and a free GitHub account. Nothing is installed on your computer.

1. Click **Deploy to Cloudflare** and sign in. Cloudflare creates the database (D1), file storage (R2) and the Worker in **your** account, and a small GitHub repository that keeps the site updated.
2. When asked for **SETUP_TOKEN**, paste any long random text (32+ characters). Every other secret is generated for you and never printed.
3. Open the new site: enter the setup code, choose your password (live strength check), connect AI, and describe your business or import your current site. Everything starts as a draft.

What it does, and does not do:

- Every build verifies the release (SHA-256 and a signed GitHub build attestation) before deploying anything.
- **Automatic updates:** your repository checks for new releases daily; each update runs the database migrations, checks the site's health and **rolls back automatically** if anything fails. Turn it off or update now from **Administration › Updates**.
- **Your own domain:** from **Administration › Cloudflare › Domain**, with a Cloudflare token that must expire within 24 hours. Test on a sub-address first; email records (MX/TXT) are never touched, and the previous records are backed up for one-click restore.
- **Cloudflare analytics in the admin:** visits, countries, bandwidth, cache, threats, DNS and Worker metrics, with a read-only token.

**No GitHub account?** Use the one-line installer instead (updates then run from the same command, with backup and automatic rollback):

```powershell
irm https://github.com/Mo-mac67/edgepress/releases/latest/download/edgepress.ps1 | iex
```

```bash
curl -fsSL https://github.com/Mo-mac67/edgepress/releases/latest/download/install.sh | bash
```

## Why EdgePress

| | EdgePress | Typical WordPress | Typical Ghost |
|---|---|---|---|
| Hosting | Cloudflare Workers, free tier | PHP + MySQL host | Node + MySQL server |
| Install | One click | Host setup, then installer | Server setup or paid hosting |
| AI | Built in: site builder, writer, translation, assistant | Plugins | Not built in |
| Leads, forms, bookings | Built in | Plugins | Not built in |
| Updates | Automatic, with health check and rollback | Core + plugins | Manual or managed |
| Global speed | Served from Cloudflare's edge | Depends on host and cache | Depends on host |

## Features

<img src="docs/images/admin.jpg" alt="EdgePress admin: overview with the approvals queue" width="860">

- **Pages and blog**: drag-and-drop blocks, revisions, scheduled publishing, menus, site search.
- **Safe publishing**: optional approval for team members (their edits to live pages wait until you approve), private preview links that expire, one-click **Undo last publish**, and a private **staging copy** to rehearse changes.
- **AI**: whole-site builder, site import, articles, translation, images, SEO diagnosis, lead scoring, visitor assistant, MCP server. Works with free Cloudflare Workers AI, Anthropic, OpenAI or Google.
- **Bookings**: staff and room calendars, **no double booking** (even for simultaneous requests), time zones, **Stripe deposits**, reminders that retry.
- **Business tools**: lead inbox, forms with file uploads, newsletter with double opt-in, Stripe checkout.
- **Themes**: every colour, font and radius is a token; three starter designs; export and import themes between sites.
- **Headless**: custom content types, public Content API with cursor paging, scoped API keys, signed webhooks.
- **Languages**: any number of site locales with RTL; the admin speaks 12 languages, with Persian built in.
- **Security**: server-enforced roles, TOTP two-factor with recovery codes, a fresh password for risky actions (domain, restore, deleting data), audit log, encrypted private data with key rotation, encrypted daily backups to your own storage.
- **Migration from WordPress**: block-editor pages become editable blocks, Yoast SEO, featured images, custom post types with ACF fields, 301 redirects for every old address; everything arrives as a draft, and a report lists anything skipped.
- **Agencies**: one console for every site, with version, health and last backup.

## Screenshots

| | |
|---|---|
| <img src="docs/images/site.jpg" alt="A site made from the Studio starter design" width="420"><br>Starter design, ready to edit | <img src="docs/images/pages.jpg" alt="Pages list with changes awaiting approval" width="420"><br>Pages: changes waiting for approval |
| <img src="docs/images/booking.jpg" alt="Appointments calendar with two staff members" width="420"><br>Bookings: staff calendars, no double booking | <img src="docs/images/data.jpg" alt="Updates and data migration status" width="420"><br>Updates: data moved and verified automatically |
| <img src="docs/images/admin-fa.jpg" alt="The admin in Persian, right to left" width="420"><br>Admin in Persian (right to left) | |

## Quality and tests

Every change runs through the same checks before a release can exist:

- **327 unit tests** (57 files) on Ubuntu and Windows: storage adapters, the record index and its migration, booking claims under parallel requests, deposits, the approval gate, preview links, WordPress conversion, backups, security helpers.
- **128 end-to-end checks** against a running server: setup, sign-in, roles, pages, Content API, forms under concurrent writes, leads, bookings, backup and restore (with the fresh-password check), languages and RTL, custom code, rate limits.
- **Restore into an empty site** (SQLite) as part of the unit suite.
- **Docker image** is built and smoke-tested (setup, sign-in, a page goes live); the installer scaffold must build on its own.
- **Typecheck and lint with zero warnings**, the PowerShell and bash installers are parsed, and the admin translation catalog must be current.
- **Releases** are built only by this repository's workflow, carry a signed GitHub build attestation and a SHA-256 checksum, and the installers refuse anything else. Updates back up first and roll back on a failed health check.

Not covered by CI: a deploy to a real Cloudflare account (CI has no Cloudflare account). The release bundle is built and attested by the release workflow, and every update checks the site's health and rolls back by itself.

## Other ways to run it

```bash
# Docker
cd apps/web && cp .env.example .env   # set ADMIN_SECRET and SETUP_TOKEN (32+ random characters)
docker compose up -d                  # http://localhost:3000

# Local development
cd apps/web && npm ci && npm run dev  # admin at /en/admin

# Developers: scaffold and deploy from your machine
npx create-edgepress my-site --cloudflare
```

Configuration and Cloudflare details: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). Security reports: [SECURITY.md](SECURITY.md).

## Releases

Only the latest version is published here and offered for download; earlier versions are listed in the [changelog](CHANGELOG.md). Every release is built by this repository's release workflow and carries a GitHub build attestation that the installers check.

If EdgePress is useful to you, a ⭐ helps other people find it.

License: MIT · © Synergion
