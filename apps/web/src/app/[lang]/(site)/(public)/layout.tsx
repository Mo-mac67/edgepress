import { SiteChrome } from "@/components/SiteChrome";

/* Every public route but the catch-all, which wraps itself (it may also serve the admin at a custom address). */
export default async function PublicLayout({ children, params }: { children: React.ReactNode; params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  return <SiteChrome lang={lang}>{children}</SiteChrome>;
}
