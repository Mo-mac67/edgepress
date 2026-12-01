import { AdminDashboard } from "@/components/admin/AdminDashboard";
import { AdminLogin } from "@/components/admin/AdminLogin";
import { AdminUIProvider } from "@/components/admin/ui";
import { getAdminAccess, getClientMode, listAdminUsers, type AdminUser } from "@/lib/admin-auth";
import { getAudit, type AuditEntry } from "@/lib/audit-store";
import { getEvents } from "@/lib/events-store";
import { getLeads } from "@/lib/leads-store";
import { notificationChannels } from "@/lib/notify";

/**
 * The admin application (auth gate + dashboard). Extracted so it can render at
 * BOTH the default `/[lang]/admin` route and a custom admin path (served by the
 * `[...slug]` catch-all when the owner changes the admin URL).
 */
export async function AdminApp({ lang }: { lang: string }) {
  const access = await getAdminAccess();
  if (!access) return <AdminLogin />;
  const { role, tabs: allowedTabs } = access;
  const isSuper = role === "super";
  const canReadLeads = isSuper || allowedTabs?.includes("leads");
  const canReadEvents = isSuper || allowedTabs?.includes("overview") || allowedTabs?.includes("activity");
  const [leads, events, clientMode] = await Promise.all([
    canReadLeads ? getLeads() : [],
    canReadEvents ? getEvents() : [],
    getClientMode(),
  ]);
  const [audit, adminUsers]: [AuditEntry[], AdminUser[]] = isSuper
    ? await Promise.all([getAudit(), listAdminUsers()])
    : [[], []];

  return (
    <AdminUIProvider>
      <AdminDashboard
        locale={lang}
        initialLeads={leads}
        events={events}
        role={role}
        audit={audit}
        adminUsers={adminUsers}
        channels={notificationChannels()}
        allowedTabs={allowedTabs}
        defaultSimple={clientMode}
      />
    </AdminUIProvider>
  );
}
