/**
 * Uploaded documents are presentation only, even in an administrator's preview: no scripts, no same-origin
 * access, ever. On the public site (`links`) a visitor's click on a link may open it in the whole window or a
 * new tab, as on any website; in the editor preview links do nothing.
 */
export function StaticHtmlFrame({ html, title, className, links = false }: { html: string; title: string; className: string; links?: boolean }) {
  return <iframe sandbox={links ? "allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation" : ""} referrerPolicy="no-referrer" srcDoc={html} title={title} className={className} />;
}
