import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { isLocale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { BookingWidget } from "@/components/BookingWidget";
import { EmbedResize } from "@/components/EmbedResize";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false } };

/** 3.8: the booking picker alone, for an iframe on another website (Appearance → Booking → Embed code). It uses
 *  this site's theme (/theme.css from the language layout) and reports its height so the iframe never scrolls. */
export default async function BookingEmbed({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const dict = getDictionary(lang);
  return (
    <main className="bg-sand px-4 py-6">
      <BookingWidget locale={lang} t={dict.booking} />
      <EmbedResize />
    </main>
  );
}
