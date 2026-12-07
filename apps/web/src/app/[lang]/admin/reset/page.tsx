import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { ownerResetOpen } from "@/lib/owner-reset";
import { OwnerResetForm } from "@/components/admin/OwnerResetForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Reset the owner password", robots: { index: false, follow: false } };

/** 4.1.1: exists only while the toolkit has a reset open for this site (lib/owner-reset.ts). */
export default async function OwnerResetPage({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  if (!(await ownerResetOpen())) notFound();
  return <OwnerResetForm lang={lang} />;
}
