# Clone a website (EdgePress 3.8)

AI Studio › **Clone a site** rebuilds an existing website in EdgePress: every page with its text exactly as written,
its pictures and fonts (copied into Media), its colours, type, corners and page width, its menu, header and footer,
its forms, and 301 redirects from the old addresses. Nothing goes live: pages arrive as drafts, a page at an address
your site already uses gets the clone as its working copy, and the design waits in Appearance as a draft.

Clone only a site you own or have the right to copy (your old site, a client's site with permission, a template you
bought). You are responsible for how you use what is copied. Sign-in, password and payment forms are never
recreated as working forms, and the source site's scripts and trackers are never copied.

## Use a ready-made template (3.9)

AI Studio › Clone a site › **Use a ready-made template**: upload a website template as a ZIP (HTML pages with their
CSS, pictures and fonts, for example one you bought). The admin opens each page in a hidden frame with scripting
switched off (the template's own scripts never run) and reads it like a site to clone.

- **Its look becomes your site's design draft:** colours, fonts (the template's own font files, and the Google Fonts
  it uses, copied into Media so your site does not depend on Google), corners, buttons, page width, header layout
  (inline, centred or menu button; over the first picture or not) and footer style. Publish it in Appearance and
  every page follows it.
- **Your site keeps** its content, menu, logo, name, contact details, footer links and footer line. No redirects are
  made.
- **Its pages arrive as drafts** at addresses of their own (the template's home page too), to take layouts from.
  Tick "put the clone into the page at the same address" to make them working copies of your pages instead.

Without a connection to Google, Google Fonts stay links (listed in the job). Interactive parts that need the
template's scripts (sliders, filters) are not copied.

## 1. Capture

### On your own computer (free, recommended)

```bash
cd apps/web                                   # in your EdgePress project
npm run clone -- https://old-site.com         # up to 20 pages
npm run clone -- https://old-site.com --pages 60
npm run clone -- https://old-site.com --login # pages behind a sign-in
npm run clone -- https://old-site.com --user me   # a browser password prompt (basic auth)
```

The command opens each page in Chromium (Playwright is already part of the project), follows the sitemap and the
site's own links, respects robots.txt, waits for lazy pictures, takes a desktop and a phone screenshot, downloads
the pictures, fonts and videos, and writes `clone-<site>-<date>.zip`. It reads one page at a time with a short pause.

- `--login` opens a normal browser window: sign in there as you always do, then press Enter in the terminal. The
  session moves to a hidden browser in memory only; nothing is written to disk and EdgePress never sees the password.
- `--user` asks for the password in the terminal (hidden) and keeps it in memory for that run only.
- Other options: `--out file.zip`, `--delay 800` (milliseconds between pages), `--yes` (skip the confirmation).

### In the cloud (Cloudflare Browser Run)

For public pages, the Studio can capture with **your own** Cloudflare account:

1. Cloudflare › My Profile › API Tokens › Create custom token, with only **Account › Browser Run › Edit** (called
   Browser Rendering in older dashboards).
   You can give it an end date.
2. AI Studio › Settings and usage: paste the account ID (Account home) and the token. The token stays on your site
   and is never shown again.

Each page takes about 12 seconds of browser time. The free plan includes 10 minutes a day; the paid plan includes
10 hours a month, then about $0.09 an hour. The Studio shows the estimate before each capture. robots.txt is
respected. Pictures on other sites are downloaded only after you approve those hosts for the job.

## 2. Review

Upload the ZIP (or capture in the cloud). The review shows:

- **Design**: colours, fonts (the site's own font files when found), corners, header layout, menu, brand name.
- **Pages**: the new address of each page, how each section will be rebuilt, and how much of its text is kept.
- **How to rebuild**, for the site or per page:
  - **Smart** (default): sections that match an EdgePress block become editable blocks (hero, cards, stats,
    pricing, team, quotes, logos, steps, gallery, FAQ, picture + text, call to action, video, map, form, text);
    anything else stays exactly as it looked as an **exact section**.
  - **Editable**: blocks everywhere (closest match; unusual layouts become text).
  - **Exact**: every section as it was (its own HTML and CSS, confined to that section).
- **AI** (optional, uses AI calls): unclear sections are shown to your AI model with their screenshot and exact
  text. An answer that leaves out text is refused and the exact section stays.

## 3. Create drafts

Pictures and fonts go to Media (folder "Clone: site"), forms to Forms, the design to Appearance (draft), redirects
to SEO › Redirects, and the pages to Pages as drafts. Review each page in the editor and publish it; publish the
design in Appearance.

## 4. Follow up

AI Studio › **Jobs and logs** keeps each clone with its log, the pages it created (with links to the editor), forms,
redirects, files, AI calls and browser time, and downloads (job JSON, log CSV). The **Assistant** answers questions
about a job or a page and proposes changes (design draft, a text, make an exact section editable, remove a block)
that run only when you click them, on drafts and working copies, with Undo.

## Limits

- Interactive parts that depend on the source site's scripts (sliders, filters, shops) are not copied; exact
  sections show their content without those scripts. Use native blocks (tabs, gallery, forms) instead.
- Very long pages: screenshots stop at 14,000 px (the content comes from the page itself, not the screenshot).
- Files over 15 MB (command) or 8 MB (server download) are skipped and listed in the job.
- A package holds at most 200 pages and 400 MB.
