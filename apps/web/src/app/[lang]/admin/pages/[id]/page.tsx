import { notFound } from "next/navigation";
import { AdminLogin } from "@/components/admin/AdminLogin";
import { PageEditor } from "@/components/admin/PageEditor";
import { AdminFrame } from "@/components/admin/AdminFrame";
import { AdminUIProvider } from "@/components/admin/ui";
import { isLocale } from "@/i18n/config";
import { hasAdminTab } from "@/lib/admin-auth";
import { getActiveLocales, getPages } from "@/lib/cms-store";
import { staleLocales } from "@/lib/ai/features";
import { canPublish, withStaged } from "@/lib/publishing";
import { isLive } from "@/lib/cms-types";

export const dynamic = "force-dynamic";

export default async function EditPage({ params, searchParams }: { params: Promise<{ lang: string; id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { lang, id } = await params;
  if (!isLocale(lang)) notFound();
  if (!(await hasAdminTab("pages"))) return <AdminLogin />;

  const stored = (await getPages()).find((p) => p.id === id);
  if (!stored) notFound();
  // The editor always works on the working copy (3.7): a live page's unpublished changes, a team member's
  // changes waiting for approval, or the draft itself.
  const page = withStaged(stored);
  const meta = { rev: stored.rev ?? 0, live: isLive(stored), hasDraft: !!stored.staged, review: stored.review, stagedBy: stored.stagedBy, stagedAt: stored.stagedAt, canUndoPublish: !!stored.lastPublishRevision };
  const [contentLocales, owner] = await Promise.all([getActiveLocales(), canPublish()]);
  // 3.8.3: after a mockup, the editor can show the drafted design (Appearance) so the page looks like the mockup.
  const designDraft = owner && (await searchParams).design === "draft" && !!(await (await import("@/lib/design-draft")).getDesignDraft())?.theme;
  return (
    <AdminUIProvider>
      <AdminFrame base={`/${lang}`} section="Pages" title="" icon="page" editor>
        <PageEditor initial={page} meta={meta} uiLocale={lang} contentLocales={contentLocales} staleLocales={staleLocales(page, contentLocales)} isOwner={owner} designDraft={designDraft} />
      </AdminFrame>

    </AdminUIProvider>
  );
}
