import { AdminDashboard } from "@/components/admin/AdminDashboard";
import { AdminLogin } from "@/components/admin/AdminLogin";
import { AdminUIProvider } from "@/components/admin/ui";
import { adminAppProps } from "@/components/admin/admin-app-props";

/**
 * The admin application (auth gate + dashboard) at the default `/[lang]/admin` route. A custom admin path is served
 * by the `[...slug]` catch-all with AdminAppAtCustomPath, which loads the same components lazily so that public pages
 * never carry the admin's code (4.0).
 */
export async function AdminApp({ lang }: { lang: string }) {
  const props = await adminAppProps(lang);
  if (!props) return <AdminLogin />;
  return (
    <AdminUIProvider>
      <AdminDashboard {...props} />
    </AdminUIProvider>
  );
}
