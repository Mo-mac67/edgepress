/**
 * Uploaded documents are presentation only, even in an administrator's preview: no scripts, no same-origin
 * access, ever. On the public site (`links`) a visitor's click on a link may open it in the whole window or a
 * new tab, as on any website; in the editor preview links do nothing.
 */
export function StaticHtmlFrame({ html, title, className, links = false, forms = false, scripts = false }: { html: string; title: string; className: string; links?: boolean; forms?: boolean; scripts?: boolean }) {
  // 3.8: forms may post (to EdgePress forms) and the owner may let the page's own scripts run. Never
  // allow-same-origin: the document keeps an opaque origin, so its scripts cannot reach the site's cookies,
  // storage or pages.
  const allow = [...(links ? ["allow-popups", "allow-popups-to-escape-sandbox", "allow-top-navigation-by-user-activation"] : []), ...(links && forms ? ["allow-forms"] : []), ...(links && scripts ? ["allow-scripts"] : [])];
  return <iframe sandbox={allow.join(" ")} referrerPolicy="no-referrer" srcDoc={html} title={title} className={className} />;
}
