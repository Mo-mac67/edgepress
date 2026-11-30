/** Uploaded documents are presentation only, even in an administrator's preview. */
export function StaticHtmlFrame({ html, title, className }: { html: string; title: string; className: string }) {
  return <iframe sandbox="" referrerPolicy="no-referrer" srcDoc={html} title={title} className={className} />;
}
