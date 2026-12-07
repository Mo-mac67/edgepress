# Changelog

## [4.1.2] - 2026-12-07

Sites built before EdgePress (the KingsPro construction and cabinetry sites) can move to EdgePress with their content looking the same.

- **Sections of those sites** show with their original markup instead of disappearing: `feature` and `processFlow` (construction), and the cabinetry "lux" sections (`luxHero`, `innerHero`, `trustBand`, `statement`, `showcase`, `splitBand`, `materialBand`, `leadBand`, `projectRows`, `processGrid`, `materialStory`, `pageEndCta`, `b2bBand`, `quotePage`, `catalog`, and `exploreFeature`, the band their home page ended with). They can be edited and added like any section (editor group "Lux design"); Persian labels included.
- **Forest Lux theme** (palette, preset and the "Lux" font pair): the lux design's own header and footer (brand name and logo from Settings, the header button from Settings › Header), on the site and in the editor canvas, and no mobile call bar, as on the original sites. Its styles are one static file (`/lux.css`, scoped to the lux parts of the page, so nothing else on the site changes) with two bundled OFL fonts (Cormorant Garamond, Manrope); CI checks the file matches its source.
- **Media:** files in `design-previews/` (pictures those sites link to) are served like other public media.
- Sites without these sections or this theme are unchanged.

Tested: every section with its defaults and with saved content (unit tests); the old cabinetry app and 4.1.2 run side by side after moving the old content with Backup › Restore and Media restore: 7 pages identical pixel for pixel at 1440 px and 390 px; the editor opens the moved pages without errors. The construction site keeps its theme, texts and pictures, but EdgePress's own header, footer and contact form differ a little from its old code. **Not run against real Cloudflare accounts** (the cloud rehearsal still waits for its secrets).

## [4.1.1] - 2026-12-06

Fixes for problems found while updating real sites with 4.1.0.

Toolkit (Windows and Bash):
- **Update a site works on one Cloudflare account at a time** (it asks which), so updating one customer's site no longer lists or touches another customer's site or your own. Nothing is selected by default; `all` leaves out every site on its own domain; such a live site is updated only when you choose its number and type its name; the last question defaults to No. Bash: "Update now?" defaults to No, and a site on its own domain needs its name typed.
- **Old sites update again:** sites that answer 404 at `/en/admin` because they have their own admin address are no longer rolled back as unhealthy (the sign-in page must answer as it did before the update); sites without rate-limit ids get new ones instead of a failed deploy; sites installed with Deploy to Cloudflare can be updated by the toolkit; older Workers without the EdgePress variables are found by their `APP_DB` database; sites from 2.x that keep content in Workers KV are listed with the reason and how to move them. Bash reads records written by the Windows toolkit (numbers, several lines) and no longer stops on a missing key.
- **Variables added in the Cloudflare dashboard are kept on every deploy** (`keep_vars`); before, a Bash update could remove them.
- **No passwords on this computer:** variables whose names look like a password, key or token are never written to the site records (records from earlier versions are cleaned on start) or to the toolkit's log, and the toolkit says to make them encrypted Secrets.
- **Reset a forgotten owner password** (new menu entry): proof of ownership is the site's Cloudflare account. The toolkit opens a one-time reset for 30 minutes (a Worker secret holding only a hash of the link), opens `/en/admin/reset#token=…`, and closes it again afterwards, also when the run stops. The page sets the new password, can turn two-factor sign-in off, shows the owner username and admin address, and signs every session out. It works once, then the page is gone. Needs the site on 4.1.1.

Sign-in:
- `SUPERADMIN_PASSWORD` signs in as the owner whatever is typed as the username (before, typing `admin` refused it). One shorter than 12 characters stays off, and the sign-in form now says why instead of "Incorrect password". Too many attempts are reported as such. The owner's two-factor code is still asked.

Tested: the reset and sign-in in Chromium (22 checks, a fresh tab opened at the link as the toolkit does, own admin address, 390 px) and on workerd with D1 behind the staging lock; the toolkit's update and reset steps run in CI with Cloudflare and the keyboard replaced (PowerShell on Linux; Windows PowerShell 5.1 is only parse-checked) and locally (Bash). **Not run against real Cloudflare accounts:** the cloud rehearsal still waits for its secrets.

## [4.1.0] - 2026-12-05

Every finding of the independent review of 4.0.0 fixed, each with a test of the scenario that failed, plus a cloud rehearsal on a test Cloudflare account (upgrade with data, restores, Stripe / email / text messages / Google in test mode, the update from the admin with a real release). Toolkit downloads are kept between runs. (4.1.0-rc.1, the same code, was published first; its attestation was checked with the new verifier.)

Security and money:
- **Custom admin address:** the admin there renders without the public site's chrome, so no site-wide snippet, custom header/footer/body code, analytics or assistant script runs next to the sign-in form or the panel.
- **Gift cards:** a card bought while Stripe was in test mode can no longer be spent once Stripe is live (counter, booking, balance). A deposit paid by gift card holds the time, charges the card once per booking and then confirms it; a request stopped half way is settled from the card's own history. After paying, only the browser that started the checkout sees the code, for two hours; anyone else with the link sees where it was emailed, masked.
- **Update from the admin:** the Cloudflare account is the one serving this site's running version, never the first account with a Worker of that name; the GitHub attestation is verified on the site itself (Fulcio certificate chain, GitHub Actions identity of release.yml, DSSE signature, Rekor's signed promise, SLSA provenance of the file); if putting the previous version back fails you are told, with what to do in the dashboard; and after a stop or Undo the database can be put back to the bookmark taken before the update (with a warning of what that discards). The token now needs D1: Edit.
- Theme files never carry or sign code (an imported theme could bring a script that ran as trusted). Credentials never follow a redirect to another site. Mockup images are private working files, not public media.

Publishing:
- **Templates:** Discard brings back the design draft you had before installing; Publish is all or nothing (pages and design), and a failed design publish puts its saved parts back.
- **Editor:** saves happen one at a time, so autosave can never cross Publish, Discard or Unpublish; Unpublish keeps unsaved edits; synced sections go live only after the page itself did; on a phone the content language can be switched; Undo keeps a version for every publish that changes what visitors get (a description too); a team member cannot trash a scheduled page whose time has come; shared preview links show the version that was shared; the mockup scrolls with the canvas.
- **Appearance:** HTML pages can be previewed; the last change is saved before Publish design.
- Approved reviews show on cached pages at once; one review per visit is decided by the database.

Data:
- **Backups:** the normal download leaves customer data out (bookings, leads, form messages, gift cards, accounts; ask for it with "With customer data", or use the encrypted full backup); a redacted restore stays inside D1's 50 queries per request whatever its size; media files can be downloaded and restored as a ZIP.
- Appointments, reviews and gift cards are listed a page at a time (older appointments on request).
- **Error log:** every reference shown to a visitor can be found (repeats counted, page references kept); keys, tokens, emails, phone and card numbers are scrubbed.
- Deleted media are refused from edge caches in every data centre.

Staging copies and the toolkit:
- A staging copy takes Stripe payments in test mode only, emails and texts only the test recipients listed in `EDGEPRESS_STAGING_EMAIL_TO` / `EDGEPRESS_STAGING_SMS_TO`, and makes customer data anonymous when a backup is restored into it.
- Toolkit (Bash and Windows): every step runs in one chosen Cloudflare account (remembered per site); Bash's Remove reports a failed delete and keeps the site record; Windows' Connect a domain puts the previous address back if the new one fails. Node.js, Wrangler and releases are kept between runs (checked weekly; releases checked against checksum and attestation every time).
- Build tools: minimatch 11.0.10 (GHSA-3924-r96c-gp9w, low).

Known limits: columns inside columns are still not offered (one level of columns, by design); Google sign-in is checked with a person present, not by the automated rehearsal. **Released before the cloud rehearsal ran** (its test-account secrets were not set yet): every automated suite passed, but the upgrade on real Cloudflare, the services in test mode and the update from the admin are to be rehearsed (*Cloud rehearsal* workflow) before 4.1.0 is used on a customer's site.

## [4.0.0] - 2026-12-04

The 4.0 release (its candidate, 4.0.0-rc.1, was published on 2026-12-03). Since the candidate: public pages no longer carry the admin's code. A custom admin address was served by importing the admin into the public page route, so some builds made visitors download about 200 KB of admin scripts; the admin there now loads on demand, and a browser test checks that public pages load none of it.

Known limits: **Update from the admin** is tested against a simulated Cloudflare API and in the Workers runtime, not yet on a real Cloudflare account; the toolkit's Update a site stays the reference way to update. The Cloudflare staging deploy in CI waits for its secrets.

Build faster:
- **Site templates:** Pages › Site templates (also in Appearance and the first-run wizard): eight complete sites for a kind of business (salon, restaurant, clinic, trades, portfolio, consulting, fitness, events) with design, menu and pages. Preview every page on a computer and a phone, install as drafts (AI can write the words for your business), publish, or discard to put everything back. Your own pages are never deleted.
- **New page:** blank, a copy of a page, or a ready layout (8).
- **Reusable sections:** save blocks as a section and insert it on any page as a copy or synced (edit once, every page changes when you publish it). Drag blocks from the Add panel onto the canvas or into Structure. AI translation now translates synced sections too (as working copies with a page, published with the whole site).
- **Code snippets** (owner only): HTML, CSS or JavaScript in the head or body, on the whole site or chosen pages, each on or off; never in the admin or previews. Appearance's custom code moved into a snippet.
- Pictures can have a different height on a computer, tablet and phone; Image and text can put the text first.

Run the business:
- **Verified customer reviews:** only a customer with a completed appointment can review it, once, through a private link (thank-you email, or Copy review link). Nothing is public until you approve it; you never edit a review. A Testimonials block can show approved reviews, marked as verified visits.
- **Google Business:** your Place ID offers every reviewer your Google review link (never only to happy customers); with a Places API key the new Google reviews block shows your rating and recent Google reviews, credited to Google, asked at most once a day.
- **Text messages (Twilio, your account):** confirmation and reminder for customers who ask for them on the booking form; STOP is honoured for good; test message.
- **Gift cards:** sell them with the new Gift cards block (Stripe Checkout; the code is emailed and shown on the page; test-mode cards are marked Test), check a balance, spend them at the counter (Appointments › Gift cards) or when booking (a card that covers the deposit pays it). The owner can issue, add back, void and email cards; team members see only the last four characters. Two redemptions at once never spend more than is left.
- Keys and tokens (Twilio, Google) are stored encrypted and never shown again.

Keep it running:
- **Update from the admin** (toolkit installs): paste a Cloudflare token (24 hours or less) and the new version is checked against its GitHub attestation, its database changes applied, tried at 0 % of visitors, then given to everyone; if anything fails the current version keeps serving. Undo puts the previous version back. The token is used once and never stored.
- **Error log:** server and admin errors with the reference visitors see, in Audit log › Errors; the Overview warns about recent ones.
- **Web-sized photos:** large photos are made smaller (WebP, 2560 px at most) in your browser before upload; on by default in Media.
- **Release candidates:** x.y.z-rc.n versions are published as GitHub pre-releases from the public branch `next`; the update check and the toolkit offer them only when asked.

Help:
- **Help & guide** rewritten for 4.0, in English and Persian (in the admin's language), with short screen recordings (templates, editing, reviews, gift cards) and a link to each place; panels link to their section with "How does this work?". Persian guide: docs/GUIDE.fa.md.
- Persian admin: field hints (placeholders) are translated too; Appointments (views, statuses, columns, actions) is translated.

Quality (for every release from now on): visual regression tests (31 screenshots), a performance budget (Lighthouse on the starter site and every template: performance 80+, accessibility, best practices and SEO 95+), an eval set of real templates, browser tests for the new business features, and a Cloudflare staging deploy in CI (once its secrets are added).

## [3.9.0] - 2026-12-02

- **Use a ready-made template:** AI Studio › Clone a site › Use a ready-made template. Upload a website template as a ZIP (HTML, CSS, pictures, fonts) and its look becomes your whole site's design draft: colours, fonts (its own font files, and the Google Fonts it uses copied into Media), corners, buttons, page width, header layout and footer style. Publish it in Appearance and every page follows it, uniformly; your content, menu, logo, name and contact details stay. The template's pages arrive as drafts with EdgePress blocks, to take layouts from. The template's scripts never run (each page is read in a frame with scripting switched off). Appearance links to it.
- **Clone reads more sites and templates correctly:** a tall `<header>` without a menu of its own (a "masthead" hero) is now the page's first section instead of being taken for the site header, and the menu bar next to it is found; titles set in `<div>`s at heading size count as headings, so such a top section becomes a hero.

## [3.8.4] - 2026-12-02

- **Everything that reaches another site works on Cloudflare again:** Import URL, Import whole site, cloning a site's pictures from the server, WordPress media, Stripe checkout and booking deposits, Google sign-in, S3 backups, notifications, Your sites status and Replicate image tools all failed on Cloudflare Workers with "Invalid redirect value", because they asked the runtime to refuse redirects in a way Workers does not support. EdgePress now follows redirects itself, one hop at a time (at most 5), checking every address on the way like the first one; requests that send data (payments, webhooks) never follow a redirect.
- **Import whole site asks before reading the site,** like Import URL already did ("Outbound requests are disabled" before). The address you approve covers the same site with and without "www.", and if it leads to another address, that one is asked about too. The first-run wizard treats the address you type as approved.

## [3.8.3] - 2026-12-01

Build from mockup, made to follow the mockup:
- **Photos come from the mockup:** the AI says where each photo (and the logo) sits in the image; your browser cuts them out, saves them in Media › Mockups and puts them in the page. Replace any that are not right. Before, every image slot was left empty.
- **The booking area becomes the real booking form:** a mockup's appointment section (service, date, time, details) is built as EdgePress's live Appointment booking block, not as steps or cards. The services it shows (name, price, duration) are listed so you can add them in Appointments; your booking settings are never changed.
- **Header and footer from the mockup:** logo, brand name, menu, header button, footer columns, opening hours and the social networks it shows go into the design draft with the colours and fonts. Menu and footer links point to pages that exist (the others are listed); contact details only fill what Site info leaves empty, since a generated mockup often shows sample ones.
- **The editor shows the result with the mockup's design:** "Open in the editor" previews the page with the design draft (a note says so) until you publish it in Appearance. Previews of a design draft (here and in Appearance) now include its header and footer too: logo, button, footer columns and hours, which were left out before (also for a cloned site's draft).
- No "Powered by EdgePress" next to the logo and no "This site runs on EdgePress." in the footer of a site built from a mockup or a clone.
- **The whole page:** the AI is asked for every section with all its text instead of a summary, and an OpenAI key now uses gpt-4.1 (gpt-4o if the account cannot use it). Clearer errors for a refused key or no credit.
- **The page's name** is the mockup's main heading when you leave it empty, never the image's file name.
- The mockup dialog and the editor's mockup bar are in Persian.

Also:
- **Admin on phones:** no page is wider than the screen anymore (header, Pages, SEO, Blog, Appearance, AI Studio); wide tables scroll inside themselves.
- The Cloudflare token for cloud capture is named after the new permission: Account › Browser Run › Edit (Browser Rendering in older dashboards).

## [3.8.2] - 2026-12-01

- **Admin pages use the whole width on large screens:** AI, Site info and Help & guide were held to a narrow column and filled only part of a wide screen; their cards now sit in two columns on wide screens (one column on narrower screens and phones, as before). The Assistant's chat column is wider.
- **Text that could not be seen:** the banner at the top of Help & guide was white text on a white card. In dark mode, the selected tab or filter (AI Studio, Collections, Forms, Courses, Blog, comments) and your own chat messages were white on white, and AI Studio's command and log boxes were blank. All are readable again.
- **Windows with file storage:** many saves to the same record at the same moment could fail with "Document is busy" while Windows was still releasing the previous save's lock; they now wait their turn as on Linux and macOS.

## [3.8.1] - 2026-12-01

Maintenance release: no changes to how EdgePress works.

- **No more update pull requests or failure emails from the public repository:** dependency updates are now prepared and tested only in the development repository, and arrive in the public repository with each release. Before, the public repository opened its own update pull requests, which could never be merged there (each release replaces its history) and sent "Run failed" and "review requested" emails.
- **GitHub Actions on Node 24:** the website and release workflows use the current versions of the Pages and build-provenance actions (configure-pages 6, upload-pages-artifact 5, deploy-pages 5, attest-build-provenance 4), ahead of GitHub retiring Node 20 for actions. Releases are still attested and checked by the installers the same way.
- **Updated:** React and React DOM 19.3.1; PGlite 0.6 (development-only Postgres test server).

## [3.8.0] - 2026-12-01

Clone a website, AI Studio, ten new blocks, and the fixes from the 3.7 review.

Clone a site (AI Studio › Clone a site):
- **Give it a website and get an editable copy:** every page with its text exactly as written, its pictures and fonts (copied into Media), its colours, type, corners and page width (as a design draft), its menu, header (logo, top bar, button) and footer (link columns, social links, contact details), its forms (rebuilt as EdgePress forms) and 301 redirects from the old addresses.
- **Free on Cloudflare's free plan:** `npm run clone -- https://your-old-site.com` opens each page in a browser on your own computer (Playwright, already part of the project), respects robots.txt, follows the sitemap and menu, takes a desktop and a phone screenshot, and writes one ZIP. Upload it in the Studio; the processing runs in your browser and the server only receives small requests.
- **Behind a sign-in:** `--login` opens a normal browser window where you sign in yourself (EdgePress never sees the password); `--user` handles a browser password prompt (asked in the terminal, kept in memory for that run only).
- **Or in the cloud:** with your own Cloudflare account ID and a Browser Run token (AI Studio › Settings), the Studio captures public pages itself. It shows the browser time first (about 12 seconds a page; the free plan includes 10 minutes a day, then the paid plan's rates apply) and respects robots.txt.
- **Smart, editable or exact:** sections that match an EdgePress block (hero, cards, stats, pricing, team, quotes, logos, steps, gallery, FAQ, picture + text, call to action, video, map, form, text) become editable blocks; anything else is kept exactly as it looked as an **exact section** (its own HTML and CSS, confined to that section). Choose per site or per page; optionally let the AI rebuild unclear sections from their screenshot, keeping their exact text (an answer that drops text is refused).
- **Checked before anything is written:** the review shows the design, each page's new address, how each section will be rebuilt and how much of its text is kept. Nothing goes live: pages arrive as drafts, a page at an address this site already uses gets the clone as its working copy, and the design waits in Appearance.
- **Your responsibility, stated plainly:** a box to confirm you have the right to copy the site. Sign-in and payment forms are never recreated as working forms, and the source site's scripts and trackers are never copied.

AI Studio:
- **Jobs and logs:** every clone is a job with its log (filter by warnings and errors), what it created (pages with links to the editor, forms, redirects, files), AI calls and browser time, and downloads (job as JSON, log as CSV, the plan and the report).
- **Assistant:** ask about a job or a page ("which sections were kept exact, and why?") or for a change; it proposes actions (change the design draft, change a text, make an exact section editable, remove a block) that run only when you click them, only on drafts and working copies, with **Undo**.
- **Settings and usage:** the cloud capture account, and AI calls per feature and provider.

Builder:
- **Ten new blocks:** buttons, pricing plans, team, logo strip, tabs, icon list, social links, map (Google Maps), form (a form built in Forms, drawn in the site's style, with steps and conditional fields) and exact section (HTML with inline SVG and CSS that applies to that section only; scripts are removed).
- **Block style:** background picture with a colour wash, gradient, border, corners, shadow, minimum height, content position, heading and text size per device, letter spacing, capitals.
- **Columns:** 1-3, 3-1, 2-3, 3-2, 1-2-1, 2-1-1 and 1-1-2 layouts, and "last column first" on phones.
- **Header and footer:** a picture logo, three header layouts (menu button, menu on the bar, centred logo), over the first section or a solid bar, a top bar (message, phone and email, social icons), the header button's text and link; footer link columns (up to four), a light footer, and X, TikTok, WhatsApp, Telegram and Pinterest links.
- **Theme:** your own fonts (upload woff2, woff, ttf or otf to Media), page width, card shadows, button capitals, heading weight and text size. **Persian and Arabic letters use Vazirmatn** (bundled, SIL Open Font License), on the site and in the admin.
- **Media:** fonts and SVG pictures can be uploaded (SVG is cleaned first: no scripts, events, external references or embedded HTML).

From the 3.7 review:
- **Bookings:** "today" is the business's own date, not the server's; day buttons in the visitor's language (Persian calendar and digits in Persian); booking texts and emails in English, French and Persian; customers can cancel or move their appointment from a private link and add it to their calendar (.ics); minimum notice, how far ahead, breaks within a day; an embed code for other websites.
- **WordPress:** columns, buttons and cover blocks become Columns, Buttons and Hero blocks; shortcodes are removed (their text stays) and listed in the report instead of showing as `[gallery …]`. SVG attachments are cleaned before they are kept.
- **ZIP templates:** the template's index.html becomes your home page's working copy; its forms become EdgePress forms (the page may send them); old addresses such as about.html redirect; meta descriptions become the pages' SEO text; Persian file names get readable Latin addresses; pictures linked from other sites can be copied into Media; an imported page may run its own scripts, isolated from the site (owner only).
- **Template JSON import** puts its design into the design draft instead of the live site, and its blocks are checked like an editor save.
- **Import from URL** asks once to read that site, explains why a request was refused, and works in every site language.
- **Assistant (Copilot)** answers in every site language, Persian included, and only proposes translations into languages the site has.
- **Settings:** the header and footer texts have a box for every site language (they were limited to English and French), and the phone button's label is translated.

Security:
- Outbound requests on a self-hosted (Node) server refuse names that point to private, loopback or link-local addresses. AI Studio routes are owner only; downloads only from hosts approved for that job; the cloud capture token is stored on your site and never shown again.
- Plain HTML forms (in imported pages) answer with a short page instead of JSON; the reply is escaped and has its own strict Content Security Policy.

Tests: 433 unit tests (73 files), 159 end-to-end checks against a running server, and 92 browser checks: the page editor (46) and the clone from the command to the published site, the new blocks, Persian pages and the Persian booking picker (46).

## [3.7.0] - 2026-12-01

A new page editor, design drafts, and pages built from mockups.

Publishing you can trust:
- **Nothing reaches visitors before Publish.** The editor saves by itself, a second after you stop, into a working copy; the live page stays as it is until you press **Publish**. **Discard** goes back to the live version. Before 3.7, saving a live page (and its autosave) changed what visitors saw at once.
- **Publish works on drafts too** (it used to save a draft page without publishing it). Unpublish, Undo the last publish, version history and preview links all work on the same working copy.
- **No overwritten work:** if someone else saves a page while you edit it, nothing is saved over it; you choose to load their version or keep yours.
- Team members' changes awaiting approval are their working copy: they see and continue them when they open the page again.
- Esc cancels a text edit on the page instead of saving it.
- Version history and search engine pings are written on publish, not on every autosave. **Unpublish** also keeps the live version in the history, and **restoring a version** first keeps the working copy it replaces (and leaves the page at its current address).
- Scheduling a draft ("Publish automatically at") is for those who may publish; a team member's changes to a scheduled page wait for approval like changes to a live page.

The page editor (Structure | Canvas | Properties):
- **The canvas is the page as visitors will see it** (header, footer and theme), always the current working copy, at **desktop, tablet or mobile width** (1440, 768, 390 px). Click any block on the canvas or in Structure to select it; its toolbar (move, duplicate, add, settings, delete) stays visible and works with the keyboard (Delete, Ctrl+D, Alt+↑/↓). Text is edited in place.
- **Undo and redo** for every change (Ctrl+Z, Ctrl+Shift+Z).
- **Style for every block:** background, text colour, space above and below, content width, alignment and visibility, with separate values for tablet and mobile, and an anchor for in-page links. Shown on the canvas immediately.
- **Columns:** blocks side by side (2, 3 or 4 columns, or narrow + wide), stacking on mobile or tablet.
- On phones and tablets the editor shows one pane at a time (Structure, Canvas, Properties).
- **Isolated canvas:** the site's custom code, analytics and chat widgets never run inside the editor.
- **One icon for one meaning** across the admin (add is +, duplicate is copy, delete is the bin, AI is the sparkle), and the editor in Persian, block forms included.

Design drafts:
- **Appearance keeps your changes as a draft**, previewed on any real page of the site (desktop or mobile). Visitors see it after **Publish design**; **Undo last publish** brings the previous design back (a menu or brand name changed after that publish keeps its newer value). Custom code is saved on its own (it never runs in previews).
- The **AI site builder** no longer changes the live site: it drafts the design (theme, menu, brand name) and the pages; a page that is already live gets the new content as its working copy instead of being taken offline.

Build from mockup:
- **Pages → Build from mockup:** upload a design image of each page (and a phone image when the mobile layout differs). The AI reads the sections, text, colours and fonts and builds **editable blocks** (or an **exact HTML copy**). Several pages share one design and menu; everything arrives as drafts and as a design draft.
- With several mockups, the first one becomes the **home page** (as its working copy if it is live). A draft that already uses a page's address keeps its earlier content in Version history.
- The mockup stays next to the canvas (side by side or as an overlay) to compare, and **Rebuild this section from the mockup** redoes one section without touching the rest.
- Uses the AI you set up: Anthropic, OpenAI or Google when a key is set (best results), otherwise Workers AI vision. Photos in a mockup are left as image slots to fill (a model cannot cut them out reliably).

Fixed: with "Require approval" on, a team member's edit to a draft whose scheduled time had passed (so it was live) changed what visitors saw without approval, and edits to a live page in the Trash went live when the owner restored it. Both now wait in the working copy.

Fixed: **Administration › Data** (index health, Rebuild, the pre-3.3 rollback copy) could not load in installs made from a release since 3.3: a `.gitignore` rule meant for the local data folder also hid its API route, so it never reached the public repository.

Also: a new address for a live page waits for Publish like any other change (a team member's new address used to be dropped); a security update of a development tool (cross-spawn); Playwright added for the browser tests.

Quality: browser tests of the editor at 1440, 768 and 390 px with the admin in English and Persian and Persian content (select, edit, cancel, move, delete and undo, styles, columns, devices, publish only on Publish, a change made elsewhere, a draft going live, the design draft); end-to-end checks of the working copy, the isolated canvas and design drafts; the Workers runtime smoke test covers the canvas.

## [3.6.2] - 2026-11-30

Speed and scale on Cloudflare's free plan, safer data, and two new ways to bring a site in.

Database (D1):
- **Every request stays inside D1's limit** of 50 queries per request on the Workers Free plan: reads and writes of many documents go in one batch (a batch counts as one query), lists use key ranges, and the background data move works in small steps. Tested on a simulated D1 that counts queries the way Cloudflare does: a large pre-3.3 site moves in steps of at most 24 queries, a page of 100 records costs 4, one 15-minute scheduled run 26.
- **A draft never leaks through the index:** every record read through the index is checked against the document itself, and a lagging index row is repaired on the spot. A document and its index row are written together, or not at all.
- **Large documents** (sites with many pages or posts) are stored in pieces, so they no longer hit D1's 2 MB row limit.

Pages:
- **Page cache on Cloudflare's edge** for visitors who are not signed in: a published page is served without rendering again, and every change shows at once (each change starts a new cache generation; copies also expire after 10 minutes). Pages with an A/B test, signed-in admins and members, and addresses with a query string always get a fresh page. Note: every visit still counts as a Worker request; the cache saves CPU time and database queries.
- Links in HTML pages now open the page in the whole window (or a new tab), instead of the site inside the page's frame. Scripts in those pages still never run.
- An address without a language (/about, /blog/hello: how most sites and WordPress link) goes to the live page in the default language in one step.

Imports:
- **Website template (ZIP):** Pages › Import template. HTML pages keep their design and become drafts; images go to the Media library; stylesheets, fonts and icons are stored once and linked; links between the pages are kept. Scripts and server code (PHP) cannot run, and are listed in a report instead of dropped silently. The ZIP is read in your browser, so large templates do not hit server limits.
- **WordPress import runs on the server:** upload the export once; the import continues step by step even if you close the tab (every 15 minutes in the background, or at full speed while the page is open), with progress, Stop and Continue. Media files are downloaded from the hosts the export lists, which you approve when you start the import (no setting to change first).
- Imported redirects take effect only once their page or post is published, so an old address never leads to a 404 while you review drafts.

Staging copies:
- **Private by default:** visitors see a sign-in page; only the site's team can open the staging copy. Restore a normal (redacted) backup into staging: passwords and keys of the staging site are kept.

Dependencies: fflate 0.8.3 in the Deploy to Cloudflare build (the release ZIP it unpacks is verified first, so the 0.8.2 issue with malformed archives could not be reached, but the fixed version is used anyway).

Quality: 350 unit tests, 141 end-to-end checks, and a new smoke test (21 checks) that runs the release bundle on the real Workers runtime (workerd) with a local D1 database and R2 bucket: setup, publishing, page cache, records, template files, the WordPress import job, redirects, scheduled jobs and the staging lock.

## [3.6.1] - 2026-11-30

Fixes found while preparing the new screenshots:
- The Persian admin no longer asks the site's AI for the few technical words it keeps in English (product names, commands), so no error message appears; the "Next steps" card is now translated too.
- Page names, appointment names and approval items are never translated by the admin translator (they are your content).
- "Anyone available" bookings go to the staff member with the fewest bookings that day.
- The approvals queue shows which team member made a change.

Docs: new screenshots, features, and a "Quality and tests" section in the README and on the website.

## [3.6.0] - 2026-11-30

One release that brings together 3.2.2 to 3.6. Updating is automatic: older data is moved to the new format in small, verified steps in the background (Administration › Updates › Data shows the progress).

Safety (3.2.2):
- **Toolkit:** every operation is tied to the site's Cloudflare account and database id; sites with the same name in different accounts are shown separately, and nothing runs against the wrong one.
- **Fresh confirmation** (password, plus the authenticator code when two-factor sign-in is on) before connecting or rolling back a domain, restoring a backup, or deleting a content type with its entries.
- **Deploy to Cloudflare:** each site gets its own rate-limit counters.
- **Starter designs** arrive as drafts; you choose when to publish the new design (pages at the same address move to the Trash, restorable).
- **Template export** contains only an explicit list of fields, never settings like keys or addresses; imported templates arrive as drafts.
- **MCP:** plugin descriptions are treated as untrusted text, never as instructions or permissions.

Records (3.3):
- Bookings, content entries, form submissions, orders and leads are stored one record each, with an index on D1, SQLite and PostgreSQL: lists page through the database instead of loading everything (Content API `?cursor=`, "Load more" for submissions). The 2,000-entries-per-type limit is now 20,000.
- The move to the new format is automatic and resumable, checks the counts before the index is used, and keeps a copy of the old data. **Prepare downgrade** writes the old format back before installing an older version.
- A restore rebuilds the index and re-reserves upcoming bookings. The restore of a backup into an empty site is part of the test suite.

Bookings (3.4):
- **No double booking**, even for two requests at the same moment: each booking reserves its time (service plus buffer) in a unique database table.
- **Staff and resources**, each with their own calendar and the services they offer; visitors can pick a person or "anyone available".
- **Deposits with Stripe:** the time is held for 40 minutes while the deposit is paid, the booking is confirmed by Stripe's signed notification, and an unpaid hold frees itself. A payment that arrives after its hold expired is kept for review under unmatched payments.
- Reminders keep retrying with backoff.

Publishing (3.5):
- **Require approval** (Site info › Community): team members' changes to live pages and posts wait as staged changes, and their drafts cannot go live, until you approve them in **Overview › Approvals**. Enforced on the server for every way of saving.
- **Private previews** expire (7 days by default) and can show the changes awaiting approval.
- **Undo last publish** puts a page back to the version that was live before.
- **Staging copy** (toolkit): a private test site with the same version and files, hidden from search engines and unable to send email, take payments or call webhooks.
- The multi-site console shows each site's health and last backup.

WordPress migration (3.6):
- Block-editor pages become **editable EdgePress blocks** (text, headings, lists, images, galleries, video, embeds, separators). Pages with plugin blocks or shortcodes stay as HTML, so nothing changes silently.
- **Yoast SEO** description, focus keyword, noindex and social image; **featured images** become post covers.
- **Custom post types** (portfolio, team, events…) become content types, with their **ACF** fields.
- **Everything arrives as a draft.** Replacing a page that is already live waits for your approval instead of taking it offline.
- Large sites import in resumable batches, and a **CSV report** lists everything that was skipped or simplified (shop products, plugin blocks, repeater fields).

## [3.2.1] - 2026-11-30

Safety (from an independent review of 3.1.3):
- **Remove a site** never deletes without a reliable backup: only a database that Cloudflare confirms does not exist skips the backup; any other error stops before anything is deleted, and the local record is kept until removal succeeded.
- **Reinstall** reuses an old database only when Cloudflare confirms it is empty; an unreadable answer stops the install.
- **Updates (toolkit):** a failed migration or deploy now goes through the same automatic rollback as a failed health check.
- **Domain connect:** every removed DNS record is put back if any later step fails; success is reported only after Cloudflare confirms the attachment; a failed site-address update is reported instead of hidden.
- **Deploy to Cloudflare:** an existing site's secrets are read before deploying, a failed read stops the deploy, and encryption keys are never generated for a site that already exists. Health check also on custom domains.
- **Automatic updates** retry when the previous Cloudflare build failed.
- **Media deletes** (single and bulk) go through the durable deletion queue; the nightly job finishes anything left.
- **Backup download** reports restorability from the final file size.
- Translating the admin with AI is owner-only. The command palette returns focus to what opened it.
- **Releases:** the previous release stays downloadable (a verified version to roll back to); older ones are removed.

Look and language:
- Page and post editors, lead details and the printable report now open in the same Fluent 2 / Azure frame (header, breadcrumb, title, command bar); sign-in, setup and the wizard use the Fluent sign-in look; dark mode is remembered.
- **Pages** uses an Azure command bar and table; every admin table uses the Azure table style.
- **Complete Persian admin ships with the release** (all interface text, no AI needed). Other languages are still completed by the site's AI on first use.

Backups:
- Toolkit **full backup**: database plus every uploaded file to this computer, and **restore uploaded files** from such a backup.

Docs: README shows the one-line installer for people without a GitHub account.

## [3.1.3] - 2026-11-29

- **Toolkit: reinstall a site that was deleted in Cloudflare.** Entering a name already recorded on this computer now offers: use a different name, reinstall from scratch, or cancel. If the old database is still in Cloudflare it explains why it cannot be reused (its encryption keys were deleted with the Worker) and, after you confirm by typing the site name, backs it up to this computer and deletes it. A leftover storage bucket can be kept (old images stay available) or emptied.
- **Remove a site** also works when the Worker was already deleted in the dashboard, and can delete the uploaded files and storage bucket too (asked separately, off by default).

## [3.1.2] - 2026-11-29

- Fixed: the Windows toolkit 3.1.1 did not start (a stray closing brace). CI now parses `edgepress.ps1` and `install.sh` on every change, so a script that cannot run can no longer be released.

## [3.1.1] - 2026-11-29

- **Toolkit update finds every site:** it signs in once and lists all EdgePress sites in your Cloudflare account(s) (plus any recorded on this computer) with their address, installed version and update method. Update one, several (`1,3`) or `all`; each site gets its own backup, health check and rollback, and a summary table at the end. Sites installed with Deploy to Cloudflare are skipped (they update themselves). Shows the latest version and a "What's new" link first.
- **Toolkit output:** UTF-8 console (no more garbled symbols), and the Cloudflare sign-in shows one clear line plus the link only in case the browser did not open.
- **Both repositories stay in step:** every release also creates a matching private release in the development repository.
- **Admin in 12 languages:** English, فارسی, العربية, Español, Français, Deutsch, Português, Türkçe, Русский, 中文, हिन्दी, 日本語 (menu in the header; Persian and Arabic right-to-left). The whole admin is translated: Persian frame text is built in, and the rest of each language (958 interface strings, extracted automatically) is translated once by the site's own AI and stored on the site, with a progress indicator. Site content shown in the admin is never translated.
- **Sidebar:** groups no longer spread out to fill the height in Simple mode.

## [3.1.0] - 2026-11-29

- **New admin in the Microsoft Fluent 2 design language (Azure-portal layout):** dark global header with search, left navigation, breadcrumb, page title, command bar and an Essentials panel (status, address, version, database and media health); Fluent System Icons, Segoe UI, 4 px corners; light and dark themes; responsive.
- **Persian admin and right-to-left layout** (switch in the header) for the frame, Overview, Media, Cloudflare and Updates. Other panels stay in English for now.
- **Media library:** folders, tags, titles, sortable list or tiles, multi-select move/tag/delete, details pane with alt text, AI tools and copyable URL. Uploaded images on the public site are resized and served as AVIF/WebP through the Cloudflare Images binding (`?w=`), edge-cached.
- **Install with Deploy to Cloudflare** (the only install path): each build verifies the release (SHA-256 + GitHub attestation), applies migrations, creates missing secrets without printing them, checks health and rolls back automatically. A daily workflow in the user's repository keeps the site updated; **Administration › Updates** shows versions and links to update now or turn it off. Sites installed with the toolkit keep updating with it.
- **Domain automation:** connect a domain from **Administration › Cloudflare › Domain** with a token that must expire within 24 hours (longer or non-expiring tokens are refused; expired tokens are deleted). Checks the name, backs up its records, replaces only A/AAAA/CNAME on that exact name (MX/TXT untouched), attaches the Worker, sets the site address, and restores everything with one click.
- **Cloudflare analytics in the admin:** visitors, requests, page views, bandwidth, cache ratio, threats, countries, zone status, SSL mode, DNS and nameservers, plus Worker requests, errors and CPU time; read-only token, encrypted at rest, cached 5 minutes.
- **Three starter designs** (Studio, Atelier, Local) in the setup wizard, with AI-generated images when AI is on.
- **Payments:** paid Stripe sessions that match no order are stored durably (encrypted) and shown on Overview until reviewed.
- **Content API:** public listings are edge-cached for 60 s; each content type is capped at 2,000 entries to keep reads bounded.
- **KV → D1 migration:** requires an empty target (or `--allow-nonempty`) and verifies every document byte-for-byte.
- Toolkit 3.1.0: continues without image resizing on accounts where the Images binding is unavailable.

## [3.0.1] - 2026-11-29

Fixes from an independent review of 3.0.0, and a new release model.

- **Data safety:** records are no longer folded into one aggregate when read (a concurrent change could be lost between the read and the delete, and the aggregate could approach D1's 2 MB row limit).
- **Backups:** restorability is judged on the final encrypted file; each archive is read back and verified before older ones are pruned; an oversize archive never pushes a good one out of retention. New: restore directly from a stored archive (Backup, Restore from archive), not limited by the 16 MiB upload size.
- **Admin isolation:** custom header, footer and body code render only on the public site, never in the admin or its sign-in page.
- **Form attachments:** each queued deletion leaves the queue only after it succeeded; on local storage only "already deleted" counts as success.
- **Installers:** strict build provenance (the signed statement must name the downloaded file and this repository's release workflow; any error stops the install, and `gh attestation verify` also runs when the GitHub CLI is present). The one-time setup link is shown on screen only and all log lines are redacted. Updates also check the sign-in page, and after a failed update offer to put the database back to the moment before it (D1 Time Travel). Fixed the empty version in the "Update ... to ...?" question.
- **Health:** `/api/health` also checks media storage.
- **Setup wizard:** an AI provider is tested before it is saved; an import that stopped early is reported as incomplete.
- **Webhooks:** the legacy `x-edgepress-signature-legacy` header is no longer sent.
- **Releases:** published from this public repository only after CI passes on the same commit; only the latest version stays downloadable.
- Note: secrets are still stored right after the first deploy; until then the setup endpoint refuses every request (no `SETUP_TOKEN`), so the window cannot be used to take over a site.

## [3.0.0] - 2026-11-29

### Added
- **New admin studio.** Rebuilt shell with a collapsible navigation rail, breadcrumb top bar, light and dark themes, and a design system (graphite neutrals, one signal accent, hairlines, tabular numbers) that every existing panel adopts through shared tokens.
- **Command palette** (Ctrl+K / Cmd+K): jump to any section or run actions (view site, theme, workspace mode, tour, guides, sign out).
- **Next steps** checklist on the dashboard: tour, AI, publishing pages, appearance, two-factor sign-in, connecting the domain, with live status and one-click actions.
- **Optional guided tour**, offered once after the first sign-in and available any time from the help button or the palette.
- **Guides** for moving from workers.dev to your own domain (sub-address first, email never touched) and for updating.
- **Password strength meter** with a live checklist (length, mixed case, numbers, symbols, no common words or site name, no repeats) on setup and password change.
- **First-run wizard rebuilt**: three-step progress, AI provider explanations, build timeline with elapsed time and typical duration, real import counts, a "what EdgePress does" overview while it works, and a finish screen with next steps, update and domain instructions.

### Changed
- The section filter in the sidebar is replaced by the command palette.

## [2.9.3] - 2026-11-29

### Fixed
- Windows toolkit stopped at "Deploying" with "Cannot bind argument to parameter 'Path' because it is null" (a download helper leaked an empty value into the bundle path).
- Running Install again after an interruption reuses the storage bucket the toolkit created without asking.

## [2.9.2] - 2026-11-29

### Fixed
- Windows toolkit waits at the R2 step: it opens the Cloudflare R2 page and continues once R2 is enabled, instead of stopping.
- Yes/no questions accept only y or n and ask again otherwise (typing "1" no longer cancels the install).
- Downloads (Node.js, release bundle, checksum) retry up to three times when a connection drops.

## [2.9.1] - 2026-11-29

### Security
- **Least-privilege, temporary Cloudflare access.** The toolkit now asks Cloudflare only for Workers, D1 and R2 access (plus read-only domain access and one address record when you connect a domain). Previously the default Wrangler sign-in requested broad permissions, including billing and email routing, and stayed on the computer. The sign-in now lives in the temporary folder and is revoked on Cloudflare's side when the toolkit finishes. A sign-in left by 2.9.0 is detected and revoked (with confirmation).
- **Domains are never touched by Easy install.** Sites start on a free workers.dev address. The new "Connect a domain" option checks the address first and refuses any address that already serves something (your current website); email (MX/TXT) and other DNS records are never modified.
- **Nothing existing is replaced.** Install stops if a Worker with the same name already exists, or if a database with the same name holds other data; reusing an existing storage bucket needs confirmation.

### Fixed
- Windows PowerShell 5.1 stopped at the first Wrangler warning (shown as a generic API error, for example at the R2 step). Wrangler messages are now read correctly and the real cause is shown.
- Easy install shows what will be created and asks before starting.

## [2.9.0] - 2026-11-29

### Added
- **Toolkit menu** (`edgepress.ps1`, run with `irm .../edgepress.ps1 | iex`): Easy install (one question), Advanced install (Cloudflare account, domain, data location, version, backups, scheduled jobs, outbound hosts, password-hash cost, email via Resend, reusable profiles, dry run), install from a saved profile, safe update, backup and point-in-time restore (Cloudflare D1 Time Travel), diagnostics with a log file, and remove.
- **Safe updates**: database backup first, health check on the new version, and an automatic rollback to the previous deployment if it does not come up healthy (both installers).
- **Release provenance**: every release bundle carries a GitHub build attestation; both installers refuse a bundle without one, in addition to the checksum.
- **Install and showcase page** in `site/`, published to GitHub Pages by `.github/workflows/pages.yml`, with OS-aware one-line install and copy button.
- `.github/CODEOWNERS` and `docs/REPO-PROTECTION.md` (branch and tag rules, immutable releases, account security).

### Changed
- Installers accept natural input: `mybakery.com` becomes the site `mybakery` and is offered as the custom domain; invalid input is explained and asked again instead of stopping. Progress is shown as numbered steps with a summary and a log in `~/.edgepress/logs`.
- Recommended Windows install no longer saves a file (`irm ... | iex`), so Windows App Control / SmartScreen does not block it.

## [2.8.0] - 2026-11-29

### Added
- **No-install setup and updates.** `edgepress.ps1` (Windows) and `install.sh` (macOS/Linux) download a portable Node.js and Wrangler to a temporary folder, deploy the prebuilt release, and remove the tools afterwards. Menu: install a site, update a site (database backup first, content and secrets untouched), back up a site, remove a site.
- **Prebuilt releases.** Every version on `main` is built in GitHub Actions into `edgepress-worker.zip` (with a SHA-256 checksum) and published as a GitHub Release with tag `v<version>`. Installs and updates deploy that bundle, so nothing is built on the user's computer.
- **Daily automatic backup** to R2 at 03:17 UTC, keeping the newest 7 (`EDGEPRESS_BACKUP_KEEP`), plus booking reminders and webhook delivery every 15 minutes, all inside the site's own Worker (no separate scheduler Worker).
- `GET /api/health`: version and storage status for uptime monitors and the updater.

### Changed
- The admin update banner points to the installer's Update option; new installs enable it automatically.
- `robots.txt` is rendered per request so one prebuilt bundle serves any site address.

### Upgrade notes
- Sites installed with 2.7 or earlier: run the installer once and choose Install with the same site name, or deploy 2.8 your usual way. To let the updater manage an existing site, its record must exist in `%USERPROFILE%\.edgepress\sites` (created by the installer).
- Cloudflare limits the number of cron triggers per account; each site uses two.

## [2.7.0] - 2026-11-29

### Added
- Quick start on Cloudflare: `npx create-edgepress my-site --cloudflare` signs in to Cloudflare if needed, creates D1 and R2, deploys, generates and stores all Worker secrets, and prints a one-time setup link.
- Three-step launch wizard: secure the admin, connect AI (free Workers AI or your own Anthropic/OpenAI/Google key, tested before saving), then import an existing website or generate one from a business description. Everything is created as drafts.
- 2FA recovery codes (10, single use, shown once, regenerable) and `POST /api/emergency-reset` for owners who lose their authenticator or password (enabled only while `EDGEPRESS_RESET_TOKEN` is set).
- Key rings with key ids for private documents, encrypted backups, checkout markers and unsubscribe links (`EDGEPRESS_DATA_KEYS`, `EDGEPRESS_PREVIOUS_ADMIN_SECRET`): rotating `ADMIN_SECRET` no longer loses data, archives, pending payments or unsubscribe links.
- `npm run migrate:kv-to-d1` (with `--dry-run`), Caddy reverse-proxy profile in `docker-compose.yml`, CI job that verifies the release tag and scaffolds from it.

### Changed
- Passwords use async PBKDF2-SHA256 (`pbkdf2-sha256$iter$salt$hash`); older hashes upgrade on the next sign-in. Workers default 100k iterations (`EDGEPRESS_PBKDF2_ITERATIONS`).
- Backup downloads redact every credential by default; `?full=1` returns a complete, encrypted backup. Backups carry a manifest (count, checksum, media list) that restore verifies; archives too large for web restore are reported as failures.
- Sanitizer rebuilt on a real HTML parser: balanced output, YouTube/Vimeo embeds, media, safe styles and aria kept; overlays and DOM clobbering removed. Custom code saved by the owner is signed and renders as written; anything unsigned is sanitized.
- Webhooks send `x-edgepress-signature-legacy` (body-only HMAC) alongside the current signature for receivers written for 2.4 or older.

### Fixed
- Login hashing no longer blocks the server; unknown usernames cost the same time as real ones.
- Rate limiting never puts all visitors in one bucket; a stranger can no longer lock the owner out; a missing Cloudflare rate-limit binding is logged instead of answering 429.
- Deleting a form submission or form now deletes its uploaded files (retried if storage fails).
- Media: one storage read per request, ETag/304, year-long cache for random-named public files, and the media sandbox CSP is no longer overridden.
- 2FA on KV no longer locks owners out after upgrading; owner settings and team changes are written atomically.
- Stripe webhooks answer without waiting for outgoing deliveries; paid sessions that cannot be matched are logged for reconciliation.
- DNS lookup failures no longer reject leads (only an explicit null MX does). Replicate results are only downloaded from Replicate hosts, with a size cap. Clear errors when `EDGEPRESS_OUTBOUND_HOSTS` blocks a request.
- Booking: the last slot of the day is offered, times skipped by daylight saving are not, failed emails back off and stop after 6 attempts, and the reminder run no longer re-reads every booking per email.
- Append-log lists compact automatically above 500 records; dropped analytics events are counted and logged.

### Upgrade notes
See [docs/MIGRATION-2.7.md](docs/MIGRATION-2.7.md).

## [2.6.0-rc.1]

- Isolate custom HTML in public views and administrative previews.
- Restrict staff permissions and avoid sending lead records to unauthorized roles.
- Harden confirmation requests, spreadsheet exports, and document backups.
- Keep new inbox records separate to avoid destructive compaction.
- Retry checkout notifications when queueing fails after an order is recorded.

This candidate is intended for staging and upgrade testing.

## Unreleased 2.5.0

- Updated and audited the dependency lockfiles.
- Removed site-specific demonstration assets and made external integrations optional.
- Hardened permissions, password recovery, payment reconciliation, uploads and backups.
- New Cloudflare scaffolds provision transactional D1 storage and their own R2 bucket.
- Updating the GitHub branch does not automatically publish the installer to npm.

# EdgePress 2.4.0-rc.1 — unreleased candidate

**Not production approved.** Adds explicit content API and MCP scopes, consent-based newsletter, generic registration response, durable webhook retry queue, optional separate scheduler and stricter CI. Existing dependency advisories, incomplete storage architecture, remaining security findings and full UI/booking scope remain blockers. See docs/MIGRATION-2.4.md, docs/SECURITY-REMEDIATION.md and docs/TEST-REPORT.md.


## 2.3.0-rc.1 — development candidate

- Signed sessions, stronger password hashing with lazy migration, API permission gates and protected setup.
- Encrypted private backup archives; restricted media serving, upload signatures, conservative HTML sanitization and outbound HTTPS host allowlist.
- Transactional reservation support, service duration/pricing metadata, buffers, calendar views and scheduled email processing.
- Updated admin navigation, theme switching, deployment templates and release checks.
- **Breaking security defaults:** existing sessions expire, secrets and setup credentials are required, headless tokens must use Authorization headers, and KV cannot accept new reservations. See [migration notes](docs/MIGRATION-2.3.md).
- **Not stable:** see [remediation matrix](docs/SECURITY-REMEDIATION.md) and [test report](docs/TEST-REPORT.md) for incomplete items and unverified targets.


All notable changes to EdgePress are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com); versions follow semver.

Get notified: **Watch → Custom → Releases** on the GitHub repo, and the admin
panel itself shows a banner when a newer release exists (checked daily).
Upgrade with `npx create-edgepress upgrade` (scaffolded sites) or `git pull`
(clones) — your content lives in your storage and is never touched by code
updates.

## [2.2.0] — 2026-07-29

### Added
- **Agency console — "Your sites"** (owner only). If you build sites for
  clients, each one is its own install with its own admin panel, version number
  and inbox. This puts them in one table: versions and which need updating,
  published page/post counts, unread lead counts, and which sites aren't
  answering. See docs/agency-console.md.
  - Each site is reached with an **API key it issued itself** (Developer → API
    keys), so access is granted and revoked on the client's side and the console
    never holds a password. The key is stored on the console install and is
    **never returned to the browser** — there's a test that greps the whole
    serialised response for it.
  - **Counts only, never content.** A console needs to know a site is alive and
    whether it needs attention; it doesn't need its customers' contact details.
    Shipping them would turn one leaked key into a breach across every site.
  - Plain `http` is refused rather than warned about — an API key sent in the
    clear is a key given away. `localhost` is the exception, for development.
  - A site being down is *reported*, not thrown: revoked key, timeout,
    unreachable and "too old to have the endpoint" each say so distinctly. A
    console that crashes when a client site is offline is useless exactly when
    you need it.
  - "Check all" polls sequentially, because each check is an outbound request
    and hosts cap those per invocation — twenty at once would report false
    failures.
- New `GET /api/site-status` on every install: what this site will tell a
  console about itself, API-key authenticated.

### Fixed
- **`npm run cf:deploy` no longer loops on Windows.** From wrangler 4.114,
  wrangler spots an OpenNext project and hands the deploy back to
  `opennextjs-cloudflare deploy`, which calls wrangler again — ending in an
  empty error message that gives no clue what went wrong. `cf:deploy` and
  `cf:preview` now go through `scripts/cf-deploy.mjs`, which cleans, builds, and
  calls wrangler's bin directly with `OPEN_NEXT_DEPLOY=1` so the hand-off
  doesn't recurse. Also sidesteps the `npm exec` wrapper that exits 1 with no
  output on Windows shells.

## [2.1.1] — 2026-07-29

### Fixed
- **Two pages could share one address, and the second became unreachable.**
  `savePage`/`savePost` matched on id only, so anything that set a slug without
  checking — renaming a page in the editor, AI generation, the site and
  WordPress importers, templates, MCP — could produce a duplicate. `getPage`
  returns the first match, so the save reported success while the content was
  invisible. The store now guarantees a slug belongs to exactly one item,
  suffixing the way WordPress does (`pricing-2`) and returning the slug it
  actually used. Suffixing rather than refusing because fifteen callers treat
  saving as infallible; failing them would trade silent loss for silent errors.
  - Renaming a page to a taken address now reports `slugChanged` so the editor
    can say which URL it got instead of quietly showing the wrong one.
  - Trashed items no longer reserve their slug — deleting a page and recreating
    it with the same address works, and the create endpoint now agrees with the
    store instead of rejecting it.
  - Saving a page over itself never renames it; only a *different* item's slug
    counts as taken.

## [2.1.0] — 2026-07-29

### Added
- **Import a WordPress site** (Pages → From WordPress). Reads the `.xml` that
  WordPress's own Tools → Export produces — no plugin on the old site, no
  database access. Closes the gap 2.0.0 listed as its biggest: migrating was
  manual, so anyone with an existing site couldn't get in the door.
  - Pages arrive with their **original HTML intact**; a migration where the
    layout shifts isn't a migration. Convert to blocks later if you want.
  - Posts keep date, author, categories and tags. Drafts stay drafts — nothing
    goes live that wasn't live.
  - **301 redirects for every old URL**, so rankings and inbound links survive
    the move from `/2023/05/post` to `/blog/post`.
  - Media is re-hosted into your own storage in batches, with links rewritten as
    each batch lands — otherwise the new site would hotlink the old one forever.
    Batched because each file is an outbound request and hosts cap those per
    invocation; a big library would die halfway through a single-shot import.
  - **Slug clashes are surfaced, not silenced.** Every WordPress site has an
    `/about` and so does a fresh install, so the first run keeps what you have,
    lists the clashes, and asks whether to replace them. Re-running changes
    nothing the second time.
  - Menus, revisions and trashed items are skipped **with counts** — nothing
    vanishes unexplained.
  - The WXR parser is dependency-free (`packages/core/src/wxr.ts`): Workers has
    no DOMParser, and an XML library would cost every install bundle size for
    one code path. 25 tests cover CDATA bodies, entity-encoded titles, `?p=`
    permalinks, and the storage round-trip.

## [2.0.0] — 2026-07-28

**First stable release.** Nothing in your site changes when you upgrade from
1.x — this marks the end of the beta, not a rewrite.

### What "stable" commits to
- **Your data stays yours and stays put.** Storage document keys are fixed. An
  upgrade never migrates, rewrites or deletes content — code and content are
  separate. Backup/restore round-trips are exercised in CI on the filesystem
  adapter; KV, Postgres and SQLite go through the same storage interface, but
  only fs runs on every commit.
- **The Content API and webhook payloads are settled.** Additive changes only
  within 2.x.
- **The theme contract is settled** — `themeCss()` emits the documented
  `--color-*` / `--font-*` / `--ui-radius` tokens, and a theme exported today
  will import into any 2.x site.
- Anything breaking gets a major version and a written migration path.

### Highlights since 1.0
- **CMS and theme are properly separated** (1.14–1.17). Every colour, font and
  corner is a token the CMS owns, so one panel restyles the whole site — a
  fully dark site needs no CSS. Themes are portable files you can carry between
  projects, with 14 designed ones in the gallery.
- **Public sandbox mode** (1.18) — run a demo anyone can sign into and change,
  which puts itself back on its own.
- **Inline editing on the page**, draft mode, structural block editing, and
  Custom-HTML pages that stay pixel-exact while still being editable.
- **Security**: username sign-in, changeable admin URL, per-member 2FA,
  sign-out-everywhere, theme-colour validation, secret scanning + push
  protection on the repo.
- **Operations**: automated releases, scheduled backups to R2, site templates,
  a CI job that installs the product the way a new user does and builds it.

### Known gaps, stated plainly
- No WordPress importer yet — migrating an existing WP site is manual. It's the
  next thing being built.
- One open advisory (`brace-expansion`, build-time only): the patched release is
  ESM-only and would break CommonJS build tooling. Tracked, not shipped-around.
- R2 media isn't included in backups or sandbox resets — only the media index.

## [1.18.0] — 2026-07-27

### Added
- **Public sandbox mode** (`EDGEPRESS_SANDBOX=1`, off by default) — run an
  instance anyone can sign into and change, which puts itself back on a
  schedule. Capture a snapshot in Settings → Sandbox, and visitors get the real
  admin panel with no signup. See docs/sandbox.md.
  - Everything about *building a site* stays editable — that's the product.
    What's refused is reaching real people (email, outbound webhooks) and
    locking the next visitor out (password, username, admin URL, sign-out
    everywhere, 2FA, restoring a backup).
  - Email is contained by **withholding the API key**, which is the same path
    every sender already takes when no key is set: it logs what it would have
    sent and moves on. A sender added later inherits that automatically.
  - Resets run **at request time**, not on a cron. A Cloudflare trigger invokes
    a `scheduled` handler the OpenNext worker doesn't export, so a trigger would
    have silently never fired. This is the same approach scheduled publishing
    already uses, and it works identically on Workers, Docker and Node.
  - A reset restores the snapshot **and removes documents that aren't in it** —
    otherwise the leads, submissions and collections visitors create would
    survive every reset and pile up forever.
  - A reset with no snapshot **does nothing** — restoring "nothing" would mean
    deleting everything, so firing before setup is a no-op, not a wipe.
  - A non-dismissible banner tells visitors their edits are temporary.

## [1.17.0] — 2026-07-27

### Added
- **Theme gallery** — 14 designed themes, up from 10 palettes. Each card shows a
  miniature page rendered in that theme's own colours, font and corner radius,
  so you see what you'd actually get instead of four colour chips.
- **A theme is now the whole design.** Presets used to carry colours only, so
  picking one left your old typography and corners in place. They now bring
  `fontPair`, `radius` and `headerStyle` too — anything a theme doesn't specify
  keeps your current setting, and your Custom CSS is never touched.
- New themes: **Paper & Ink** (long-form reading), **Studio Noir** (dark
  portfolio), **Clinic Blue** (health/services) and **Terracotta** (hospitality).
- **`themes/` in the repo** — every theme as a portable `.edgepress-theme.json`,
  the exact format Import theme accepts. Generated from the gallery, with a CI
  check so the files can never drift from the code.

### Fixed
- **9 of the 14 themes had an unreadable primary button.** White-on-accent was
  hardcoded until `accentInk` existed, which hid it; measuring every theme
  surfaced it. Light accents (mint, gold, amber) now carry dark button text, and
  accents that should keep white text were nudged darker until they clear it.
  The default theme's indigo moved #6366f1 → #5b5bef for the same reason (4.47:1
  → 5.02:1). A test now holds every theme to WCAG AA on body text, headings and
  the primary button, so a new theme can't ship unreadable.

### Changed
- **create-edgepress publishes from CI** when its version changes, after a smoke
  test that scaffolds a project and builds it. Publishing was a manual step
  someone had to remember, which is why the registry sat weeks behind the repo.
  Needs an `NPM_TOKEN` repo secret.

## [1.16.2] — 2026-07-27

### Security
- **Dependency upgrades closing 13 of 14 advisories** — Next.js 16.2.9 → 16.2.11
  (9 of them), plus `postcss` → 8.5.23 and `sharp` → 0.35.3 pinned through
  `overrides` so no stale transitive copy survives.
- `@opennextjs/cloudflare` is unpinned from 1.20.1 → ^1.20.2; the exact pin only
  existed because 1.20.2 needs Next ≥ 16.2.11, which we now have.
- **Not fixed, deliberately:** a ReDoS advisory in `brace-expansion`. The patched
  release is ESM-only, so forcing it would break every CommonJS build tool that
  `require()`s it. It is a build-time dependency and never runs on your site;
  we'll take it when the toolchain moves.

## [1.16.1] — 2026-07-27

### Security
- **Theme colours are validated before they reach a stylesheet.** `themeCss`
  output is injected into a `<style>` inside a Custom-HTML page's iframe, so an
  unvalidated colour value could close that tag and inject markup. Values are
  now restricted to `#hex`, colour keywords, and `rgb()`/`hsl()`; anything else
  falls back to the default. This matters most for the new **Import theme**
  feature — a theme file from a stranger can no longer carry a payload.

### Fixed
- The bundled `followups` workflow pinged a **hardcoded site URL**, so every
  install would have called someone else's domain on a daily schedule. It now
  reads a `SITE_URL` repository variable and skips cleanly when it isn't set.
- Removed a leftover project name from the bundled editor launch config.
- Changing **Primary** in Appearance moves the heading colour with it again —
  unless you've deliberately set a different heading colour, in which case the
  two stay independent.

## [1.16.0] — 2026-07-27

### Added
- **Heading colour is its own theme token.** `brand` was doing two jobs at once
  — heading TEXT and dark-section BACKGROUND — which made a dark site
  impossible (dark headings on a dark canvas). Headings now read a separate
  `heading` token that defaults to `brand`, so existing sites look identical
  while a dark theme can finally have light headings.
- **`accentInk` — the text colour on accent surfaces.** Primary buttons were
  hardcoded white-on-accent, unreadable when the accent is light (mint, yellow).
  Now themeable, defaulting to white.
- **A dark preset: "Midnight & Mint".** One click gives a genuinely dark site —
  dark canvas and cards, light headings, mint accent with dark button text —
  entirely from the Appearance panel, no hand-written CSS. It's also proof the
  theme layer really owns presentation.

### Fixed
- The mobile sticky bar's "Call" button used dark brand text on the page
  background — invisible under a dark theme. It and three other
  white-on-accent spots now use the new tokens.

## [1.15.0] — 2026-07-27

### Changed
- **CMS and theme are now cleanly separated** (standard content/presentation
  split — see docs/architecture-cms-vs-theme.md). The theme owns *all* visual
  design; content stays presentation-agnostic.
  - **Surfaces are themeable** — new `bg` (page canvas) and `surface`
    (cards/panels/inputs) theme tokens. Every block and base style now reads
    `bg-surface` / `var(--color-bg)` instead of a hardcoded white, so a theme
    can drive the whole palette — including a fully **dark** site — from the
    Appearance panel with no hand-edited CSS. Defaults are white, so existing
    light sites are pixel-identical.
  - The **admin panel is pinned** to a fixed light workspace regardless of the
    site theme, so a dark site theme never restyles the dashboard.

### Added
- **Export / Import theme** (Appearance) — a theme is now a portable
  `*.edgepress-theme.json` file: colours, fonts, corners and custom CSS, with
  **no content and no business info**. Export it to reuse a design on another
  site, or import one someone shared. (Starter kits still bundle theme +
  seed content together; the theme alone is independently portable.)

## [1.14.0] — 2026-07-27

### Fixed
- **Theme is now separate from Custom-HTML content** — a full-document
  Custom-HTML page renders in an isolated iframe that couldn't see the site
  theme, so the Appearance panel (e.g. accent colour) had no effect on it. The
  renderer now injects the CMS theme variables (`:root{--color-*}`) into every
  Custom-HTML page, so its CSS can reference them (e.g. `--mint: var(--color-accent)`)
  and the CMS actually drives the design. Content and theme are no longer fused.

## [1.13.0] — 2026-07-27

### Added
- **Two-factor authentication for team members** — each team member can now turn
  on their own TOTP 2FA (Settings → Two-factor), and it's enforced at their
  login (previously owner-only). The owner sees a 2FA badge next to each member
  in Admin users and can **Reset 2FA** for anyone who loses their device.
  Backward-compatible; the owner's own sign-in is unaffected.

## [1.12.0] — 2026-07-27

### Added
- **Scheduled backups** — the backup endpoint can now be called headlessly with
  a token (`EDGEPRESS_BACKUP_TOKEN`), and `?archive=1` writes a full JSON backup
  off-site to your R2 bucket (`backups/…json`). Point any scheduler (GitHub
  Actions, cron-job.org, a Cloudflare cron worker) at it for daily off-site
  backups — see docs/scheduled-backups.md. Restore stays one-click in Settings.

## [1.11.0] — 2026-07-27

### Added
- **Site templates (starter kits)** — export a site's design + structure (theme,
  menus, pages, brand settings) as one JSON, then apply it to a new site to spin
  up a client project fast (Settings → Developer). Business-specific contact
  info, leads and users are never included, and applying a template never
  overwrites the target site's contact info.

## [1.10.0] — 2026-07-27

### Added
- **Structural editing on the page** — for block pages, hovering a block in
  "Edit on page" shows a toolbar to **move it up/down, add a block below, or
  delete it** — right on the live preview. Changes respect draft mode (Publish
  to go live). (Block pages only; Custom-HTML pages keep their hand markup.)

## [1.9.0] — 2026-07-27

### Added
- **Edit images in place** — in "Edit on page", click any image and the floating
  bar lets you set a new image URL (paste one from the Media library). Works on
  Custom-HTML pages, design preserved; the change is saved into the page HTML.

## [1.8.0] — 2026-07-27

### Added
- **Draft mode for on-page editing** — while "Edit on page" is active, inline
  text/link edits are held as an unpublished DRAFT (autosave is suspended). A
  bar shows "draft (not published)" with **Publish changes** and **Discard** so
  you review before anything goes live.

## [1.7.0] — 2026-07-27

### Added
- **Client-ready mode** — one toggle (Settings, owner only) makes the admin open
  in the clean Simple workspace by default for everyone, so a site you hand to a
  client is uncluttered out of the box (each person can still switch to Pro).
- **Sign out everywhere** — an owner action that ends every active session at
  once (bumps a session epoch that invalidates all cookies). For a lost device
  or a departing team member. Backward-compatible; nobody is locked out (password
  sign-in still works).

## [1.6.0] — 2026-07-26

### Added
- **Automated releases** — a GitHub Action publishes a GitHub Release (with the
  matching CHANGELOG section as notes) on every `v*` tag push. This is what
  powers the in-admin "update available" banner across all installs — no manual
  release step per version.

### Changed
- **Analytics events are sharded** across 4 keys per week instead of one weekly
  doc. Pageviews are high-volume and a single read-modify-write doc raced and
  throttled under load; sharding cuts write contention and lost-updates ~4x
  while keeping dashboard reads inside the Workers free-tier subrequest budget.
  Backward-compatible — existing history (legacy + single-doc weeks) is still read.

## [1.5.0] — 2026-07-26

### Added
- **Simple / Pro workspace toggle** — a switch in the admin top bar. *Simple*
  shows only the everyday essentials (Dashboard, Pages, Blog, Media, Menus,
  Leads, Appearance, Security, Help) and gets the advanced sections out of the
  way; *Pro* shows everything. The choice is remembered per browser.

## [1.4.0] — 2026-07-26

### Added
- **Username sign-in** — the login screen now takes an optional username. Team
  members sign in with their name + password; the owner can set a login
  username (Settings → “Sign-in & admin URL”). Backward-compatible: the owner
  can always sign in with just the password, so no one is ever locked out.
- **Changeable admin URL** — move the admin off the guessable default `/admin`
  to any path (Settings, owner only). The default is then disabled; recovery
  escape hatch is the `ADMIN_PATH` env var. Reserved routes are rejected.

### Note
- Multi-user with per-tab permissions, a super-admin/owner role, and optional
  TOTP 2FA already shipped in 1.0 (Settings → team + 2FA); sessions expire
  after 8 hours.

## [1.3.0] — 2026-07-26

### Added
- **Edit links & buttons in place** — the inline "Edit on page" editor now edits
  link and button text, and a floating bar lets you change a link/button
  **destination** (href) — for both block and Custom-HTML pages, design untouched.

## [1.2.0] — 2026-07-26

### Added
- **Inline visual editing (“Edit on page”)** — toggle *Edit on page* in the
  editor and edit text directly on the live preview. For block pages, click any
  heading, paragraph, card, step, FAQ or CTA text and type. For **Custom-HTML
  pages it edits text in place while preserving the exact design** — only text
  nodes change; the CSS, layout and markup are saved back untouched, and the
  other language in a bilingual page is left alone. Only a signed-in admin gets
  edit affordances — never a visitor.
- **Per-language Custom HTML** — a `mode:"html"` page can now hold different
  HTML per language (checkbox “Different HTML per language” in the editor;
  switch languages with the tabs above). Rendering falls back to the shared
  HTML for any locale you leave blank, so existing pages are unchanged.
- **Dashboard traffic charts** — a “Page views over time” timeline + “Top
  pages”, so analytics show life even on a site with visitors but no leads yet;
  every chart now has a friendly empty state instead of a blank card.
- **Find & Replace in the code editor** — Ctrl+F / Ctrl+H, visible match
  highlighting, and Replace / Replace-all to change a word everywhere at once.

### Changed
- **AI Site Builder** now gets stronger design + copy direction (section
  rhythm, business-specific copy, cohesive palette/typography), so generated
  drafts read less generic.
- `create-edgepress --cloudflare` **auto-bakes `SITE_URL`** after the first
  deploy (writes the live workers.dev URL into `wrangler.jsonc` + `.env.production`
  and redeploys once) — sitemaps/OG/canonical URLs are correct with no manual step.

### Fixed
- `npm run cf:deploy` / `cf:preview` now **wipe `.next` + `.open-next` first**
  (new `npm run clean`), so a stale incremental cache can never repackage and
  ship older code.
- Removed a stray NUL byte embedded in `packages/ai/src/features.ts` — the
  translation-signature separator is now a Unicode escape instead of a raw
  null character. Runtime behaviour is identical (signatures are unchanged),
  but the file is clean UTF-8 and greppable again.

## [1.1.0] — 2026-07-24

### Added
- **Plugins (RFC-002)** — declarative, edge-safe plugins: a JSON manifest
  bundles reusable snippets + settings + an optional **AI-agent skill** that
  the MCP server teaches any connected agent. Install/uninstall in
  Developer → Plugins. No third-party code runs on your site.

### Fixed (found by installing from scratch on a real domain)
- `create-edgepress` produced an unbuildable project after the core/ai
  package split — the scaffold now bundles `packages/{core,ai}` and rewrites
  the aliases, so `next build` passes.
- The `--cloudflare` wizard could create a local-only KV namespace →
  deploy failed 10041. Now idempotent (reuse by name) + `--remote`.
- A fresh install 500'd on every page when `SITE_URL` was still a template
  placeholder — the layout now guards `metadataBase` and never crashes.
- Clearer "activate Workers AI / add a key" guidance across all AI features.

### Changed
- Professional graphite **admin theme** with crisp focus/hover/disabled
  states, always-visible keyboard focus, and quiet data tables.
- "Blank HTML page" quick action in Pages for fully bespoke pages.

## [1.0.0] — 2026-07-23

First public release. 🎉

### Content & publishing
- Block-based page builder (20+ block types, drag & drop, per-language
  fields) with revisions, autosave, and a full **Edit HTML** mode per page
- Scheduled publishing (read-time, no cron), Trash/Restore, Duplicate, and
  signed draft **preview links** — for pages and posts
- Blog with categories/tags, moderated **comments**, Visual/HTML source view
- **Collections** (custom content types) with typed fields, **relations**
  (`?expand=1`), CSV import/export, and a public Content API + API keys
- Built-in **site search**, nested menus, redirect manager (wildcards),
  reusable **snippets** (`[snippet name]`), N-locale content with RTL
- **Courses** (LMS-lite) at `/learn`, optional community **forum**,
  appointment **booking** with deterministic double-booking protection

### Forms, marketing & commerce
- Form builder: validation rules, multi-step, conditional fields, file
  uploads, per-form email notifications, spam heuristics, CSV, embeds
- **Newsletter**: subscriber list + batched campaigns with signed
  one-click unsubscribe
- **Stripe payment block** via hosted Checkout (card data never touches
  the site) with signed webhooks and an orders list
- Lead CRM with AI replies, analytics with anomaly alerts, A/B headline
  testing, printable report

### AI (provider-agnostic + BYOK)
- Free Cloudflare Workers AI by default; bring your own Anthropic / OpenAI /
  Google / Ollama key with per-feature routing and a call budget
- Generate pages and whole sites, import any site/URL/screenshot/HTML file
  as editable content, whole-site translation, article writer (single +
  bulk), transcription, image generation, semantic media search, SEO
  diagnosis, visitor assistant, **MCP server**

### Platform
- Runs free on Cloudflare Workers (KV + R2); self-hosts on Docker or Node
  with filesystem / SQLite / Postgres storage and S3-compatible media
- Owner/team roles with per-tab permissions, TOTP 2FA, optional Google SSO,
  audit log, one-file backup/restore, hardened rate limits
- Professional graphite **admin theme**, WCAG AA contrast, a11y semantics
- 120 unit tests + 111-check integration suite run against production
  builds in CI (typecheck + lint + unit, integration, Docker smoke)
