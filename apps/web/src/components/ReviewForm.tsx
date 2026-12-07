"use client";

import { useState } from "react";

type Dict = { intro: string; rating: string; star: string; stars: string; text: string; textPlaceholder: string; name: string; nameHint: string; consent: string; submit: string; sending: string; thanks: string; pending: string; already: string; invalid: string };

/** 4.0: the review form (stars, words, the name to show and the customer's consent). */
export function ReviewForm({ bookingId, token, locale, defaultName, t }: { bookingId: string; token: string; locale: string; defaultName: string; t: Dict }) {
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [text, setText] = useState("");
  const [name, setName] = useState(defaultName);
  const [consent, setConsent] = useState(false);
  const [state, setState] = useState<"idle" | "sending" | "done">("idle");
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(""); setState("sending");
    const hp = (new FormData(e.currentTarget).get("company") as string) || "";
    const res = await fetch("/api/reviews", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bookingId, t: token, rating, text, name, consent, locale, _hp: hp }) });
    const d = await res.json().catch(() => ({}));
    if (res.ok) setState("done");
    // The customer's language for the answers they can get; the server's words otherwise.
    else { setError(res.status === 409 ? t.already : res.status === 403 ? t.invalid : d.error || "Error"); setState("idle"); }
  }

  if (state === "done") return <div className="card mt-8 p-8 text-center" role="status"><p className="font-display text-xl font-bold text-heading">{t.thanks}</p><p className="mt-2 text-ink-soft">{t.pending}</p></div>;
  const shown = hover || rating;
  return (
    <form onSubmit={submit} className="card mt-8 space-y-5 p-6 sm:p-8">
      <p className="text-ink-soft">{t.intro}</p>
      <fieldset>
        <legend className="mb-2 text-sm font-semibold text-ink">{t.rating}</legend>
        <div className="flex gap-1" role="radiogroup" aria-label={t.rating} onMouseLeave={() => setHover(0)}>
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n} ${n === 1 ? t.star : t.stars}`} onClick={() => setRating(n)} onMouseEnter={() => setHover(n)}
              className={`text-4xl leading-none transition ${n <= shown ? "text-accent" : "text-line"}`}>★</button>
          ))}
        </div>
      </fieldset>
      <label className="block text-sm font-semibold text-ink">{t.text}
        <textarea className="field mt-1.5 min-h-32" required minLength={3} maxLength={1500} value={text} placeholder={t.textPlaceholder} onChange={(e) => setText(e.target.value)} />
      </label>
      <label className="block text-sm font-semibold text-ink">{t.name}
        <input className="field mt-1.5" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        <span className="mt-1 block text-xs font-normal text-ink-soft">{t.nameHint}</span>
      </label>
      <input type="text" name="company" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" />
      <label className="flex items-start gap-2.5 text-sm text-ink">
        <input type="checkbox" className="mt-1" checked={consent} onChange={(e) => setConsent(e.target.checked)} required />
        <span>{t.consent}</span>
      </label>
      {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
      <button type="submit" className="btn-primary w-full" disabled={state === "sending" || rating === 0}>{state === "sending" ? t.sending : t.submit}</button>
    </form>
  );
}
