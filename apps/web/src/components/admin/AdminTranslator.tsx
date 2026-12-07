"use client";

import { useEffect, useState, type RefObject } from "react";
import { dictionaryFor, isRtl, setLoadedDictionary, type AdminLang } from "./i18n";

/* Translates the whole admin in place: every text node and placeholder/title/aria-label whose exact English
   text is in the admin catalog is replaced; anything else (page titles, leads, messages) is left alone.
   A MutationObserver keeps newly rendered parts translated. Missing strings are completed by the site's AI
   once, in the background, and stored on the site for everyone. */

const ATTRS = ["placeholder", "title", "aria-label"] as const;
const SKIP = new Set(["SCRIPT", "STYLE", "TEXTAREA", "INPUT", "CODE", "PRE", "KBD"]);

function translateTree(root: Node, dict: Record<string, string>) {
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const raw = node.nodeValue ?? "";
      const t = raw.trim();
      const tr = t && dict[t];
      if (tr && tr !== t) node.nodeValue = raw.replace(t, tr);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    if (el.closest("[data-no-translate],[contenteditable='true']")) return;
    // Fields keep what is typed in them, but their placeholder, title and label are interface text (4.0).
    // Only when it changes: setting an attribute to the same value is still a mutation, and the observer below
    // would translate it again, forever.
    for (const a of ATTRS) { const v = el.getAttribute(a); const tr = v && dict[v.trim()]; if (tr && tr !== v) el.setAttribute(a, tr); }
    if (SKIP.has(el.tagName)) return;
    for (const child of Array.from(el.childNodes)) visit(child);
  };
  visit(root);
}

export function AdminTranslator({ lang, root }: { lang: AdminLang; root: RefObject<HTMLElement | null> }) {
  const [progress, setProgress] = useState<{ missing: number; total: number; error?: string } | null>(null);
  useEffect(() => {
    if (lang === "en") return;
    let stopped = false;
    let observer: MutationObserver | null = null;
    // 4.0: toasts and dialogs render outside the shell (AdminUIProvider): translated and laid out in the same language.
    const overlays = () => Array.from(document.querySelectorAll<HTMLElement>("[data-admin-overlays]"));
    for (const o of overlays()) { o.setAttribute("dir", isRtl(lang) ? "rtl" : "ltr"); o.setAttribute("lang", lang); }
    const apply = (target?: Node) => {
      const dict = dictionaryFor(lang);
      if (target) { translateTree(target, dict); return; }
      if (root.current) translateTree(root.current, dict);
      for (const o of overlays()) translateTree(o, dict);
    };
    (async () => {
      const res = await fetch(`/api/admin/ui-language?lang=${lang}`, { cache: "no-store" }).catch(() => null);
      const data = res?.ok ? await res.json() : { strings: {}, missing: 0, total: 0 };
      if (stopped) return;
      setLoadedDictionary(lang, data.strings ?? {});
      apply();
      if (root.current) {
        observer = new MutationObserver((muts) => {
          const dict = dictionaryFor(lang);
          for (const m of muts) {
            if (m.type === "characterData") translateTree(m.target, dict);
            else if (m.type === "attributes") translateTree(m.target, dict);
            else m.addedNodes.forEach((n) => translateTree(n, dict));
          }
        });
        const watch = { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...ATTRS] };
        observer.observe(root.current, watch);
        for (const o of overlays()) observer.observe(o, watch);
      }
      let missing = Number(data.missing ?? 0);
      const total = Number(data.total ?? 0);
      if (missing > 0 && !data.ai) { setProgress({ missing, total, error: "Turn on AI in Settings › AI (the free option is enough) to finish translating the admin." }); return; }
      while (!stopped && missing > 0) {
        setProgress({ missing, total });
        const r = await fetch("/api/admin/ui-language", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lang }) }).catch(() => null);
        const d = r ? await r.json().catch(() => ({})) : {};
        if (!r?.ok) { setProgress({ missing, total, error: d.error || "Translation paused. It continues next time you open the admin." }); return; }
        setLoadedDictionary(lang, d.added ?? {});
        apply();
        missing = Number(d.missing ?? 0);
      }
      if (!stopped) setProgress(null);
    })();
    return () => { stopped = true; observer?.disconnect(); for (const o of overlays()) { o.removeAttribute("dir"); o.removeAttribute("lang"); } };
  }, [lang, root]);
  if (!progress) return null;
  const pct = progress.total ? Math.round(100 * (1 - progress.missing / progress.total)) : 0;
  return (
    <div className="az-translating" role="status" data-no-translate>
      {progress.error ? <span>{progress.error}</span> : <><span>Translating the admin… {pct}%</span><i style={{ width: `${pct}%` }} /></>}
    </div>
  );
}
