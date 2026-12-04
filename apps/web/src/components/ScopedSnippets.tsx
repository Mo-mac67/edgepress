"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import type { ScopedSnippet } from "@/lib/code-snippets";

/**
 * 4.0 code snippets for chosen pages (or for every page but those). They run in the browser on the pages they are
 * for, also when a visitor moves between pages without a full reload, and are taken out again when the visitor
 * leaves the page (what a script already did stays done). External scripts keep their order.
 */
export function ScopedSnippets({ items }: { items: ScopedSnippet[] }) {
  const pathname = usePathname();
  useEffect(() => {
    const path = (pathname || "/").replace(/\/+$/, "") || "/";
    const added: Node[] = [];
    for (const it of items) {
      const here = it.paths.includes(path);
      if (it.scope === "pages" ? !here : here) continue;
      // A contextual fragment's scripts run when it is inserted (unlike HTML set with innerHTML).
      const frag = document.createRange().createContextualFragment(it.html);
      for (const s of Array.from(frag.querySelectorAll("script"))) if (s.src && !s.hasAttribute("async")) s.async = false;
      const nodes = Array.from(frag.childNodes);
      for (const n of nodes) (n as Element).setAttribute?.("data-ep-snippet", it.id);
      if (it.placement === "head") document.head.append(...nodes);
      else if (it.placement === "body-start") document.body.prepend(...nodes);
      else document.body.append(...nodes);
      added.push(...nodes);
    }
    return () => { for (const n of added) n.parentNode?.removeChild(n); };
  }, [pathname, items]);
  return null;
}
