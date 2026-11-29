import { notFound } from "next/navigation";
import { AdminLogin } from "@/components/admin/AdminLogin";
import { PageEditor } from "@/components/admin/PageEditor";
import { AdminUIProvider } from "@/components/admin/ui";
import { isLocale } from "@/i18n/config";
import { hasAdminTab } from "@/lib/admin-auth";
import { getActiveLocales, getPages } from "@/lib/cms-store";
import { staleLocales } from "@/lib/ai/features";

export const dynamic = "force-dynamic";

export default async function EditPage({ params }: { params: Promise<{ lang: string; id: string }> }) {
  const { lang, id } = await params;
  if (!isLocale(lang)) notFound();
  if (!(await hasAdminTab("pages"))) return <AdminLogin />;

  const page = (await getPages()).find((p) => p.id === id);
  if (!page) notFound();
  const contentLocales = await getActiveLocales();
  return (
    <AdminUIProvider>
      <PageEditor initial={page} uiLocale={lang} contentLocales={contentLocales} staleLocales={staleLocales(page, contentLocales)} />
    </AdminUIProvider>
  );
}
