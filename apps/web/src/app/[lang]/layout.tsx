import type { Metadata } from "next";
import { redirectOrNotFound } from "@/lib/redirect-guard";
import "../globals.css";
import { dir, isLocale } from "@/i18n/config";
import { getActiveLocales } from "@/lib/cms-store";
import { SandboxBanner } from "@/components/SandboxBanner";
import { isStaging } from "@/lib/staging";
import { isSandbox, maybeResetSandbox, sandboxLogin, sandboxResetMinutes } from "@/lib/sandbox";

const TITLE = "EdgePress — the AI-native CMS that runs free on the edge";
const DESCRIPTION =
  "A block-based site builder, CRM, automated SEO and a full AI suite in one self-hostable app. This is the default EdgePress site — edit everything in the admin panel.";

/** Never let a missing/placeholder SITE_URL crash every page (a fresh install
 *  ships a template value) — fall back to localhost when it isn't a valid URL. */
function metadataBaseUrl(): URL {
  try {
    return new URL(process.env.SITE_URL || "http://localhost:3000");
  } catch {
    return new URL("http://localhost:3000");
  }
}

export const metadata: Metadata = {
  metadataBase: metadataBaseUrl(),
  title: TITLE,
  description: DESCRIPTION,
  alternates: { languages: { en: "/en", fr: "/fr" } },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
  },
};

export async function generateStaticParams() {
  return (await getActiveLocales()).map((lang) => ({ lang }));
}

export default async function LangLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ lang: string }>;
}) {
  const { lang } = await params;
  // Format-invalid first segments (e.g. /old-page.html or /legacy/deep/post
  // from a migrated site): only the PAGE below knows the full path, so it —
  // not this layout — consults the redirect rules. A redirect thrown here
  // would see just the first segment and lose a wildcard rule's tail.
  if (!isLocale(lang)) {
    return (
      <html lang="en">
        <body>{children}</body>
      </html>
    );
  }
  // Well-formed but inactive locales (e.g. /de) 404 — after a redirect check.
  if (!(await getActiveLocales()).includes(lang)) await redirectOrNotFound(`/${lang}`);

  // Sandbox instances put themselves back on a schedule, evaluated here rather
  // than by a cron (the OpenNext worker exports no `scheduled` handler, so a
  // Cloudflare trigger would never fire). No-ops instantly when not a sandbox.
  await maybeResetSandbox();

  const fonts = "ep-local-fonts";

  return (
    <html lang={lang} dir={dir(lang)} className={`${fonts} h-full`}>
      {/* suppressHydrationWarning: browser extensions (Grammarly & co.) inject
          data-* attributes into <body> before React hydrates — that mismatch
          is theirs, not ours, and shouldn't scare every site owner in dev. */}
      <body suppressHydrationWarning className="flex min-h-full flex-col">
        {/* Live theme from the CMS Appearance panel — served by the dynamic
            /theme.css route so accent/fonts/radius edits apply without a
            redeploy. Falls back to the on-brand @theme defaults in globals. */}
        {/* eslint-disable-next-line @next/next/no-css-tags -- Theme CSS is generated from site settings at runtime. */}
        <link rel="stylesheet" href="/theme.css" />
        {isSandbox() && <SandboxBanner minutes={sandboxResetMinutes()} login={sandboxLogin()} />}
        {isStaging() && <div className="bg-violet-700 py-1 text-center text-xs font-bold text-white">Staging copy: not public. Email, text messages and payments only to test addresses and in test mode</div>}
        <div className="flex flex-1 flex-col">{children}</div>
      </body>
    </html>
  );
}
