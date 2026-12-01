import { notFound } from "next/navigation";
import { AdminLogin } from "@/components/admin/AdminLogin";
import { PostEditor } from "@/components/admin/PostEditor";
import { AdminFrame } from "@/components/admin/AdminFrame";
import { AdminUIProvider } from "@/components/admin/ui";
import { isLocale } from "@/i18n/config";
import { hasAdminTab } from "@/lib/admin-auth";
import { getActiveLocales, getPosts } from "@/lib/cms-store";

export const dynamic = "force-dynamic";

export default async function EditPost({ params }: { params: Promise<{ lang: string; id: string }> }) {
  const { lang, id } = await params;
  if (!isLocale(lang)) notFound();
  if (!(await hasAdminTab("blog"))) return <AdminLogin />;

  const post = (await getPosts()).find((p) => p.id === id);
  if (!post) notFound();
  return (
    <AdminUIProvider>
      <AdminFrame base={`/${lang}`} section="Blog" title="" icon="edit" editor>
        <PostEditor initial={post} uiLocale={lang} contentLocales={await getActiveLocales()} />
      </AdminFrame>

    </AdminUIProvider>
  );
}
