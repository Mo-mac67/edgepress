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

- **Visual page editor**: Structure, canvas and properties side by side. The canvas is the page as visitors will see it, at desktop, tablet or mobile width; click a block to edit it in place, style it per device, put blocks in columns, undo anything. Edits are a working copy until you press Publish.
- **Site templates** (4.0): eight complete sites for a kind of business (salon, restaurant, clinic, trades, portfolio, consulting, fitness, events), previewed page by page on a computer and a phone, installed as drafts (AI can write the words for your business), published or discarded in one click. Each is checked for speed and accessibility before every release.
- **Reusable sections** (4.0): save blocks as a section and insert it anywhere as a copy or **synced** (edit once, every page follows when you publish it); drag blocks from the Add panel onto the page.
- **Clone a website**: give it your old site's address and get an editable copy: pages with their exact text, pictures and fonts, colours, menu, header and footer, forms and redirects from the old addresses. Free on Cloudflare's free plan (`npm run clone -- https://old-site.com` runs on your computer and can sign in for you), or in the cloud with your own Browser Run. Sections EdgePress has a block for become editable blocks; the rest stays exactly as it looked. Everything arrives as drafts, followed in **AI Studio** with its log, results and an assistant ([guide](docs/site-clone.md)).
- **Use a ready-made template**: upload a website template (ZIP) and its look (colours, fonts, corners, buttons, header and footer style) becomes your whole site's design, for every page, while your content stays; its pages arrive as editable drafts. The template's scripts never run. See [docs/site-clone.md](docs/site-clone.md).
- **Build from a mockup**: upload a design image of each page; the AI builds editable pages and a design draft from it (with your own Anthropic, OpenAI or Google key, or Workers AI).
- **Pages and blog**: revisions, scheduled publishing, menus, site search.
- **Safe publishing**: optional approval for team members (their edits to live pages wait until you approve), private preview links that expire, one-click **Undo last publish**, and a private **staging copy** to rehearse changes.
- **AI**: whole-site builder, site import, articles, translation, images, SEO diagnosis, lead scoring, visitor assistant, MCP server. Works with free Cloudflare Workers AI, Anthropic, OpenAI or Google.
- **Bookings**: staff and room calendars, **no double booking** (even for simultaneous requests), time zones, **Stripe deposits**, reminders that retry, text messages through your own Twilio account (4.0).
- **Verified reviews and Google** (4.0): only customers with a completed appointment can review, once; nothing is public until you approve it; every reviewer is offered your Google review link, and a Google reviews block shows your Google rating, credited to Google.
- **Gift cards** (4.0): sold online with Stripe (code emailed and shown on the page), spent at the counter or to pay a booking deposit, balance checks, never spent twice.
- **Business tools**: lead inbox, forms with file uploads, newsletter with double opt-in, Stripe checkout.
- **Blocks**: hero, cards, stats, pricing, team, logos, tabs, icon list, gallery, quotes, FAQ, buttons, social links, map, forms, bookings, payments, columns and exact HTML sections, each styled per device (background picture, gradient, border, shadow, height).
- **Themes**: every colour, font and radius is a token; your own fonts; header layouts, top bar and footer columns; changes are a design draft previewed on your real pages until you publish; three starter designs; export and import themes between sites.
- **Headless**: custom content types, public Content API with cursor paging, scoped API keys, signed webhooks.
- **Languages**: any number of site locales with RTL; the admin speaks 12 languages, with Persian built in.
- **Security**: server-enforced roles, TOTP two-factor with recovery codes, a fresh password for risky actions (domain, restore, deleting data), audit log, encrypted private data with key rotation, encrypted daily backups to your own storage.
- **Migration from WordPress**: block-editor pages become editable blocks, Yoast SEO, featured images, custom post types with ACF fields, 301 redirects for every old address (active once the page is live); everything arrives as a draft, and a report lists anything skipped. Upload the export once: the import runs on the server and keeps going if you close the tab.
- **Bring your own template**: import a website template as a ZIP. Every HTML page keeps its design and becomes a draft, images go to the Media library, links between pages are kept.
- **Fast on the free plan**: published pages are served from Cloudflare's edge cache to visitors, every change shows at once, and every request stays inside the free plan's database limits.
- **Agencies**: one console for every site, with version, health and last backup.
- **Update from the admin** (4.0, one-line installer sites): paste a short-lived Cloudflare token; the new version is verified, tried at 0 % of visitors, then switched on, with one-click undo.
- **Help in your language** (4.0): Help & guide in English and Persian with short screen recordings; [Persian guide](docs/GUIDE.fa.md).

## Screenshots

| | |
|---|---|
| <img src="docs/images/site.jpg" alt="A site made from the Studio starter design" width="420"><br>Starter design, ready to edit | <img src="docs/images/pages.jpg" alt="Pages list with changes awaiting approval" width="420"><br>Pages: changes waiting for approval |
| <img src="docs/images/booking.jpg" alt="Appointments calendar with two staff members" width="420"><br>Bookings: staff calendars, no double booking | <img src="docs/images/data.jpg" alt="Updates and data migration status" width="420"><br>Updates: data moved and verified automatically |
| <img src="docs/images/admin-fa.jpg" alt="The admin in Persian, right to left" width="420"><br>Admin in Persian (right to left) | <img src="docs/images/editor.jpg" alt="The page editor: structure, the page at desktop width, and block style settings" width="420"><br>Page editor: columns, per-device style, publish only on Publish |

## Quality and tests

Every change runs through the same checks before a release can exist:

- **538 unit tests** (88 files) on Ubuntu and Windows: storage adapters, the record index and its migration, booking claims under parallel requests, deposits, reviews and their private links, gift cards (two redemptions at once never overspend, one card per Stripe payment), text messages and opt-outs, the approval gate, preview links, WordPress conversion and the import job, template ZIPs (including hostile archives), backups, security helpers, the block tree and block styles, synced sections, site templates, the one-click update plan and GitHub's real build attestation checked signature by signature (Sigstore), the site clone, scoped CSS and SVG cleaning.
- **263 browser checks** in Chromium at 1440, 768 and 390 px, with the admin in English and Persian: the page editor (select, edit, cancel, move, delete and undo, styles, columns, devices, publish only on Publish, edits made elsewhere, design drafts), the site builder (new page, sections, drag and drop, synced sections, site templates), the site clone from the clone command to the published site, and the business features (a completed visit's review from link to approval to the site, Google Business, text messages, gift cards bought, redeemed and used for a booking).
- **Visual regression**: 31 screenshots (public pages at three widths, admin tabs, editor, dialogs, light and dark) compared with approved baselines.
- **Performance budget**: Lighthouse (mobile) on the starter site and every built-in template: performance 80+, accessibility, best practices and SEO 95+, with limits on script and page weight.
- **Eval set**: four real website templates rebuilt by template import and scored for text, sections and colour.
- **D1 query budget**: a simulated D1 database counts queries the way Cloudflare does, and every tested request path must stay inside the free plan's 50 queries per request (a large data move: at most 24 per step; one scheduled run: 26).
- **163 end-to-end checks** against a running server: setup, sign-in, roles, pages (working copy, conflicts, the isolated canvas, design drafts), Content API, forms under concurrent writes, leads, bookings, template and WordPress imports, redirects, backup and restore (with the fresh-password check), languages and RTL, custom code, rate limits.
- **The real Workers runtime**: the release bundle runs on workerd with a local D1 database and R2 bucket (setup, publishing, page cache, records, scheduled jobs, the staging lock, the one-click update against a mock of Cloudflare's API, reviews and gift cards on D1).
- **Restore into an empty site** (SQLite) as part of the unit suite.
- **Cloud rehearsal** before a release is used on a customer's site (4.1): on a test Cloudflare account, the previous release is installed with data and upgraded, backups are restored, Stripe, email, text messages and Google Places run in test mode from start to finish, and the update from the admin installs a real release, is undone and the database put back.
- **Docker image** is built and smoke-tested (setup, sign-in, a page goes live); the installer scaffold must build on its own.
- **Typecheck and lint with zero warnings**, the PowerShell and bash installers are parsed, and their update and password-reset steps run with Cloudflare and the keyboard replaced (which sites are listed and chosen, what is confirmed, what is written to disk and to the log); the admin translation catalog must be current.
- **Releases** are built only by this repository's workflow, carry a signed GitHub build attestation and a SHA-256 checksum, and the installers refuse anything else. Updates back up first and roll back on a failed health check.

Not covered by CI yet: a deploy to a real Cloudflare account. The staging deploy ([docs/cloudflare-staging.md](docs/cloudflare-staging.md)) is in CI and runs once its Cloudflare secrets are added; until then the Workers runtime itself is tested locally. The release bundle is built and attested by the release workflow, and every update checks the site's health and rolls back by itself.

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

The latest version (and the previous stable one) is published here and offered for download; earlier versions are listed in the [changelog](CHANGELOG.md). Release candidates (x.y.z-rc.n) are GitHub pre-releases from the `next` branch, offered only to sites that ask for them. Every release is built by this repository's release workflow and carries a GitHub build attestation that the installers check.

If EdgePress is useful to you, a ⭐ helps other people find it.

License: MIT · © Synergion
