"use client";

import { useEffect } from "react";

/**
 * A page that failed. A server error carries a reference (its digest), stored with the error in the owner's
 * error log (Audit log → Errors), so the visitor can quote it.
 */
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <section className="container-page py-24 text-center">
      <h1 className="text-3xl font-bold">Something went wrong / Une erreur s’est produite</h1>
      <p className="mt-3 text-ink-soft">Please try again. / Veuillez réessayer.</p>
      {error.digest && (
        <p className="mt-4 text-sm text-ink-soft">
          Reference / Référence: <code className="rounded bg-sand px-1.5 py-0.5 font-mono text-ink" data-error-ref>{error.digest}</code>
        </p>
      )}
      <button onClick={reset} className="btn-primary mt-6">
        Try again / Réessayer
      </button>
    </section>
  );
}
