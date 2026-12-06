import { adminAppProps } from "@/components/admin/admin-app-props";
import { LazyAdminDashboard, LazyAdminLogin, LazyAdminUIProvider } from "@/components/admin/AdminAppLazy";

/** The admin at a custom admin path (served by the public catch-all route), with its code loaded lazily (4.0). */
export async function AdminAppAtCustomPath({ lang }: { lang: string }) {
  const props = await adminAppProps(lang);
  if (!props) return <LazyAdminLogin />;
  return (
    <LazyAdminUIProvider>
      <LazyAdminDashboard {...props} />
    </LazyAdminUIProvider>
  );
}
