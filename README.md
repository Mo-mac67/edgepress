<div align="center">

# EdgePress

**The AI-native CMS that runs on Cloudflare's free tier.**
Website, blog, leads, bookings and an AI site builder: one app, no server to rent, installed with one command.

[![Release](https://img.shields.io/github/v/release/Mo-mac67/edgepress?label=release&color=f38020)](https://github.com/Mo-mac67/edgepress/releases/latest)
[![CI](https://github.com/Mo-mac67/edgepress/actions/workflows/ci.yml/badge.svg)](https://github.com/Mo-mac67/edgepress/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Runs on Cloudflare Workers](https://img.shields.io/badge/runs%20on-Cloudflare%20Workers-f38020?logo=cloudflare&logoColor=white)](https://workers.cloudflare.com)

[Install](#install-in-one-command) · [Why EdgePress](#why-edgepress) · [Features](#features) · [Website](https://mo-mac67.github.io/edgepress/) · [Changelog](CHANGELOG.md)

<img src="docs/images/site.jpg" alt="A site built with EdgePress" width="860">

</div>

## Install in one command

Nothing to install first. You need a free Cloudflare account.

**Windows** (PowerShell, no admin rights):

```powershell
irm https://github.com/Mo-mac67/edgepress/releases/latest/download/edgepress.ps1 | iex
```

**macOS / Linux** (Terminal):

```bash
curl -fsSL https://github.com/Mo-mac67/edgepress/releases/latest/download/install.sh | bash
```

About two minutes later your site is live. The browser opens the setup page:

1. **Secure the admin**: choose a password (with a live strength check).
2. **Connect AI**: free Cloudflare Workers AI, or your own Anthropic, OpenAI or Google key. It is tested before it is saved.
3. **Build the site**: describe your business, or paste the address of your current website to import it. Everything starts as a draft.

What the installer does, and does not do:

- Verifies the download (SHA-256 and a signed GitHub build attestation) before deploying anything.
- Asks Cloudflare only for Workers, D1 and R2 access, and **revokes that sign-in when it finishes**.
- Never touches your DNS or email records. Connecting a domain is a separate, opt-in step that refuses any address already serving a website.
- Updates back up the database first and **roll back automatically** if the new version does not pass its health checks.

## Why EdgePress

| | EdgePress | Typical WordPress | Typical Ghost |
|---|---|---|---|
| Hosting | Cloudflare Workers, free tier | PHP + MySQL host | Node + MySQL server |
| Install | One command | Host setup, then installer | Server setup or paid hosting |
| AI | Built in: site builder, writer, translation, assistant | Plugins | Not built in |
| Leads, forms, bookings | Built in | Plugins | Not built in |
| Updates | One command, with backup and rollback | Core + plugins | Manual or managed |
| Global speed | Served from Cloudflare's edge | Depends on host and cache | Depends on host |

## Features

<img src="docs/images/admin.jpg" alt="EdgePress admin dashboard" width="860">

- **Pages and blog**: drag-and-drop blocks, revisions, scheduled publishing, draft previews, menus, site search.
- **AI**: whole-site builder, site import, articles, translation, images, SEO diagnosis, lead scoring, visitor assistant, MCP server.
- **Business tools**: lead inbox, forms with file uploads, bookings with reminders, newsletter with double opt-in, Stripe checkout.
- **Themes**: every colour, font and radius is a token; export and import themes between sites.
- **Headless**: custom content types, public Content API, scoped API keys, signed webhooks.
- **Languages**: any number of locales, RTL support, glossary, outdated-translation flags.
- **Security**: server-enforced roles, TOTP two-factor with recovery codes, audit log, encrypted private data with key rotation, encrypted daily backups to your own storage.
- **Migration**: WordPress import with 301 redirects; multi-site agency console.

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
