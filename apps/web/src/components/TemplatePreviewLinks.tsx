"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * In a template preview, a link to one of the template's pages opens that page of the preview; every other link
 * and every form does nothing (the preview never leaves itself or sends anything).
 */
export function TemplatePreviewLinks({ base, locale, slugs }: { base: string; locale: string; slugs: string[] }) {
  const router = useRouter();
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!a) return;
      e.preventDefault();
      const url = new URL((a as HTMLAnchorElement).href, location.href);
      if (url.origin !== location.origin) return;
      const path = url.pathname.replace(new RegExp(`^/${locale}(?=/|$)`), "").replace(/^\/+|\/+$/g, "");
      if (!slugs.includes(path)) return;
      router.push(`${base}${path ? `?p=${encodeURIComponent(path)}` : ""}`);
      window.scrollTo(0, 0);
      // The template library's page tabs follow (same origin only).
      if (window.parent !== window) window.parent.postMessage({ type: "ep-template-page", slug: path }, location.origin);
    };
    const onSubmit = (e: SubmitEvent) => e.preventDefault();
    document.addEventListener("click", onClick, true);
    document.addEventListener("submit", onSubmit, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("submit", onSubmit, true);
    };
  }, [base, locale, slugs, router]);
  return null;
}
