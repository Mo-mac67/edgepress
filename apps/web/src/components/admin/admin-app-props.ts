import "server-only";
import { getAdminAccess, getClientMode, listAdminUsers, type AdminUser } from "@/lib/admin-auth";
import { getAudit, type AuditEntry } from "@/lib/audit-store";
import { getEvents } from "@/lib/events-store";
import { getLeads } from "@/lib/leads-store";
import { notificationChannels } from "@/lib/notify";

/** What the admin needs from the server, or null when the visitor must sign in. Shared by both ways of serving it. */
export async function adminAppProps(lang: string) {
  const access = await getAdminAccess();
  if (!access) return null;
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
  return {
    locale: lang, initialLeads: leads, events, role, audit, adminUsers,
    channels: notificationChannels(), allowedTabs, defaultSimple: clientMode,
  };
}
