import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { isLocale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { ReviewForm } from "@/components/ReviewForm";
import { reviewInvite } from "@/lib/reviews-store";
import { getIntegrations, googleReviewUrl } from "@/lib/integrations";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  const { lang } = await params;
  return { title: getDictionary(lang).review.title, robots: { index: false, follow: false } };
}

/** 4.0: a customer reviews a completed visit, from the private link in the thank-you email. */
export default async function ReviewPage({ params, searchParams }: { params: Promise<{ lang: string; id: string }>; searchParams: Promise<{ t?: string }> }) {
  const { lang, id } = await params;
  if (!isLocale(lang) || !/^[\w-]{1,120}$/.test(id)) notFound();
  const { t = "" } = await searchParams;
  const dict = getDictionary(lang).review;
  const invite = await reviewInvite(id, t);
  const placeId = (await getIntegrations().catch(() => ({ google: undefined }))).google?.placeId;
  const google = placeId ? googleReviewUrl(placeId) : "";
  return (
    <section className="bg-cream min-h-screen">
      <div className="container-page max-w-2xl pb-16 pt-32">
        <h1 className="section-title text-center">{dict.title}</h1>
        {"error" in invite ? (
          <p className="card mt-8 p-6 text-center text-ink-soft" role="alert">{dict.invalid}</p>
        ) : (
          <>
            <p className="mt-4 text-center text-ink-soft">{dict.visit}: {invite.service ? `${invite.service} · ` : ""}{new Intl.DateTimeFormat(lang === "fa" ? "fa-IR" : lang === "fr" ? "fr-CA" : "en-CA", { timeZone: "UTC", weekday: "long", year: "numeric", month: "long", day: "numeric" }).format(new Date(`${invite.visit}T00:00:00Z`))}</p>
            {invite.reviewed ? (
              <p className="card mt-8 p-6 text-center" role="status">{dict.already}</p>
            ) : (
              <ReviewForm bookingId={id} token={t} locale={lang} defaultName={invite.name} t={dict} />
            )}
          </>
        )}
        {/* Offered to everyone, whatever they wrote here (asking only happy customers is not allowed by Google). */}
        {google && !("error" in invite) && (
          <p className="mt-8 text-center text-sm text-ink-soft">{dict.google} <a className="font-semibold text-accent-dark underline" href={google} target="_blank" rel="noopener noreferrer">{dict.googleButton}</a></p>
        )}
      </div>
    </section>
  );
}
