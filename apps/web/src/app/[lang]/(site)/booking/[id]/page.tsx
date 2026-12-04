import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { isLocale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { BookingManage } from "@/components/BookingManage";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  const { lang } = await params;
  return { title: getDictionary(lang).booking.manageTitle, robots: { index: false, follow: false } };
}

/** 3.8: the customer's own appointment, opened from the private link in their email. */
export default async function BookingManagePage({ params, searchParams }: { params: Promise<{ lang: string; id: string }>; searchParams: Promise<{ t?: string }> }) {
  const { lang, id } = await params;
  if (!isLocale(lang) || !/^[\w-]{1,120}$/.test(id)) notFound();
  const { t = "" } = await searchParams;
  const dict = getDictionary(lang);
  return (
    <section className="bg-cream min-h-screen">
      <div className="container-page max-w-2xl pb-16 pt-32">
        <h1 className="section-title text-center">{dict.booking.manageTitle}</h1>
        <BookingManage locale={lang} id={id} token={t} t={dict.booking} />
      </div>
    </section>
  );
}
