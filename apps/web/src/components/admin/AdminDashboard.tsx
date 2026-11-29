"use client";

import { csvTextCell } from "@edgepress/core/csv";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import pkg from "../../../package.json";
import { useRouter } from "next/navigation";
import { BrandMark } from "@/components/BrandMark";
import { Icon } from "@/components/Icon";
import { BarList, Donut, TimeBars } from "@/components/charts";
import { BlogPanel, MediaPanel, MenuPanel, PagesPanel, SitePanel } from "./CmsPanels";
import { HelpPanel } from "./HelpPanel";
import { MarketplacePanel } from "./MarketplacePanel";
import { CollectionsPanel } from "./CollectionsPanel";
import { FormsPanel } from "./FormsPanel";
import { DeveloperPanel } from "./DeveloperPanel";
import { SitesPanel } from "./SitesPanel";
import { TabPermissionsCard } from "./TabPermissionsCard";
import { SeoPanel } from "./SeoPanel";
import { NewsletterPanel } from "./NewsletterPanel";
import { BookingCard } from "./BookingCard";
import { CoursesPanel } from "./CoursesPanel";
import { AiPanel } from "./AiPanel";
import { CopilotPanel } from "./CopilotPanel";
import { ThemePanel } from "./ThemePanel";
import { CommandPalette, Guide, NextSteps, Tour, useFirstVisitTour, type Command } from "./Studio";
import PasswordMeter, { passwordChecks } from "./PasswordMeter";
import { useAdminUI } from "./ui";
import { computeAnalytics, detectAnomalies } from "@/lib/analytics";
import type { SiteEvent } from "@/lib/events-store";
import type { AuditEntry } from "@/lib/audit-store";
import type { AdminUser, Role } from "@/lib/admin-auth";
import type { NotificationChannels } from "@/lib/notify";
import { LEAD_STATUSES, type Lead, type LeadStatus } from "@/lib/types";
import type { Locale } from "@/i18n/config";

const STATUS_LABEL: Record<LeadStatus, string> = {
  new: "New",
  contacted: "Contacted",
  quoted: "Quoted",
  won: "Won",
  lost: "Lost",
};
const PALETTE = ["#16324f", "#e0a52e", "#1c4066", "#c2861a", "#5a6571", "#9aa4ae"];
type Tab = "overview" | "booking" | "copilot" | "leads" | "marketplace" | "pages" | "menu" | "blog" | "collections" | "forms" | "media" | "courses" | "appearance" | "seo" | "newsletter" | "ai" | "site" | "developer" | "sites" | "activity" | "settings" | "audit" | "help";
const ALL_TAB_IDS: Tab[] = ["overview", "booking", "leads", "marketplace", "activity", "audit", "pages", "menu", "blog", "collections", "forms", "media", "courses", "seo", "newsletter", "appearance", "site", "developer", "sites", "settings", "help"];
const OWNER_ONLY_TABS: readonly Tab[] = ["appearance", "site", "ai", "copilot", "developer", "sites", "audit"];
const NO_LEADS: Lead[] = [];

function subscribeToStorage(listener: () => void) {
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}

function getStoredAdminMode(): "simple" | "pro" | null {
  try {
    const mode = localStorage.getItem("ep-admin-mode");
    return mode === "simple" || mode === "pro" ? mode : null;
  } catch {
    return null;
  }
}

function getStoredUpdateDismissal(): boolean {
  try {
    return sessionStorage.getItem("ep-update-dismissed") === "1";
  } catch {
    return false;
  }
}

export function AdminDashboard({
  locale,
  initialLeads,
  events,
  role,
  audit,
  adminUsers,
  channels,
  allowedTabs = null,
  defaultSimple = false,
}: {
  locale: Locale;
  initialLeads: Lead[];
  events: SiteEvent[];
  role: Role;
  audit: AuditEntry[];
  adminUsers: AdminUser[];
  channels: NotificationChannels;
  allowedTabs?: string[] | null;
  defaultSimple?: boolean;
}) {
  const router = useRouter();
  const base = `/${locale}`;
  const [tab, setTab] = useState<Tab>(() => role === "super" || allowedTabs?.includes("overview") ? "overview" : (ALL_TAB_IDS.find(x => allowedTabs?.includes(x)) ?? "help"));
  const [compact,setCompact]=useState(false);
  const [dark,setDark]=useState(false);
  const [palette, setPalette] = useState(false);
  const [guide, setGuide] = useState<"domain" | "update" | null>(null);
  const [tourOpen, setTourOpen] = useFirstVisitTour();
  useEffect(() => {
    const listener = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((x) => !x); } };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
  const [leads, setLeads] = useState(initialLeads);
  const [days, setDays] = useState(30);
  // Simple vs Pro workspace: Simple shows only the everyday essentials and gets
  // the advanced sections out of the way; Pro shows everything. Persisted per browser.
  const SIMPLE_TABS: Set<string> = new Set(["overview", "pages", "blog", "media", "menu", "leads", "booking", "appearance", "settings", "help"]);
  // Server "client-ready" default (defaultSimple), overridable per-browser.
  const storedMode = useSyncExternalStore(subscribeToStorage, getStoredAdminMode, () => null);
  const [modeOverride, setModeOverride] = useState<"simple" | "pro" | null>(null);
  const mode = modeOverride ?? storedMode ?? (defaultSimple ? "simple" : "pro");
  const changeMode = (m: "simple" | "pro") => {
    setModeOverride(m);
    try { localStorage.setItem("ep-admin-mode", m); } catch {}
    if (m === "simple" && !SIMPLE_TABS.has(tab)) setTab(isSuper || allowedTabs?.includes("overview") ? "overview" : "help");
  };

  const isSuper = role === "super";
  const canSeeLeads = isSuper || allowedTabs?.includes("leads") === true;
  const visibleLeads = canSeeLeads ? leads : NO_LEADS;
  const analytics = useMemo(() => computeAnalytics(visibleLeads, events, days), [visibleLeads, events, days]);
  const anomalies = useMemo(() => detectAnomalies(visibleLeads, events), [visibleLeads, events]);
  const unread = visibleLeads.filter((l) => !l.read).length;

  async function signOut() {
    await fetch("/api/admin/logout", { method: "POST" });
    router.refresh();
  }

  const canSee = (id: Tab) => isSuper || id === "help" || (!OWNER_ONLY_TABS.includes(id) && allowedTabs?.includes(id) === true);
  const rawGroups: { title: string; items: { id: Tab; label: string; icon: Parameters<typeof Icon>[0]["name"]; badge?: number }[] }[] = [
    {
      title: "Workspace",
      items: [
        { id: "overview", label: "Dashboard", icon: "chart" },
        // Neutral name: "Copilot" reads as a Microsoft brand (and assumes
        // which AI the owner uses) — the id stays for saved tab permissions.
        { id: "copilot", label: "Assistant", icon: "star" },
        { id: "leads", label: "Leads", icon: "user", badge: unread || undefined },
        { id: "booking", label: "Appointments", icon: "list" },
        { id: "marketplace", label: "Marketplace", icon: "gavel" },
        { id: "activity", label: "Activity", icon: "refresh" },
        ...(isSuper ? [{ id: "audit" as Tab, label: "Audit log", icon: "shield" as const }] : []),
      ],
    },
    {
      title: "Content",
      items: [
        { id: "pages", label: "Pages", icon: "list" },
        { id: "menu", label: "Menus", icon: "menu" },
        { id: "blog", label: "Blog", icon: "edit" },
        { id: "collections", label: "Collections", icon: "grid" },
        { id: "forms", label: "Forms", icon: "list" },
        { id: "courses" as Tab, label: "Courses", icon: "info" as const },
        { id: "media", label: "Media", icon: "image" },
      ],
    },
    {
      title: "Growth",
      items: [
        { id: "seo" as Tab, label: "SEO", icon: "chart" as const },
        { id: "newsletter" as Tab, label: "Newsletter", icon: "mail" as const },
        { id: "ai" as Tab, label: "AI", icon: "star" as const },
      ],
    },
    {
      title: "Administration",
      items: [
        { id: "appearance", label: "Appearance", icon: "star" },
        { id: "site", label: "Site info", icon: "building" },
        ...(isSuper ? [{ id: "developer" as Tab, label: "Developer", icon: "code" as const }] : []),
        ...(isSuper ? [{ id: "sites" as Tab, label: "Your sites", icon: "building" as const }] : []),
        { id: "settings", label: "Security", icon: "lock" },
        { id: "help", label: "Help & guide", icon: "info" },
      ],
    },
  ];
  // Per-admin tab permissions: hide disallowed tabs (super always sees all).
  const groups = rawGroups
    .map((g) => ({ ...g, items: g.items.filter((i) => canSee(i.id) && (mode === "pro" || SIMPLE_TABS.has(i.id))) }))
    .filter((g) => g.items.length > 0);
  const active = groups.flatMap((g) => g.items).find((i) => i.id === tab);

  const allItems = groups.flatMap((g) => g.items.map((it) => ({ ...it, group: g.title })));
  const commands: Command[] = [
    ...allItems.map((it) => ({ id: "tab-" + it.id, label: it.label, group: it.group, run: () => setTab(it.id) })),
    { id: "view", label: "View the live site", group: "Actions", hint: "new tab", run: () => window.open(base, "_blank", "noopener") },
    { id: "theme", label: dark ? "Switch to light theme" : "Switch to dark theme", group: "Actions", run: () => setDark((x) => !x) },
    { id: "mode", label: mode === "pro" ? "Simple workspace (fewer sections)" : "Pro workspace (all sections)", group: "Actions", run: () => changeMode(mode === "pro" ? "simple" : "pro") },
    { id: "tour", label: "Start the guided tour", group: "Help", run: () => setTourOpen(true) },
    { id: "domain", label: "How to connect your domain", group: "Help", run: () => setGuide("domain") },
    { id: "update", label: "How updates work", group: "Help", run: () => setGuide("update") },
    { id: "out", label: "Sign out", group: "Account", run: signOut },
  ];

  return (
    <div className={`ep3 ${dark ? "ep3-dark" : ""}`} data-compact={compact || undefined}>
      {/* The admin is its own app: hide the public site header/footer around it. */}
      <style dangerouslySetInnerHTML={{ __html: "body>header,body>footer{display:none!important}" }} />
      <aside className="ep3-rail" data-tour="nav" aria-label="Admin navigation">
        <div className="ep3-brand">
          <BrandMark size={28} />
          <div className="ep3-hide-compact"><b>EdgePress</b><span>{role === "super" ? "Owner" : "Team"} · v{pkg.version}</span></div>
          <button type="button" className="ep3-icon-btn ep3-collapse" aria-label={compact ? "Expand sidebar" : "Collapse sidebar"} onClick={() => setCompact((x) => !x)}><Icon name="menu" size={16} /></button>
        </div>
        <button type="button" className="ep3-search" data-tour="search" onClick={() => setPalette(true)} aria-label="Search or jump to (Ctrl K)">
          <Icon name="search" size={15} /><span className="ep3-hide-compact">Search or jump to…</span><kbd className="ep3-hide-compact">Ctrl K</kbd>
        </button>
        <nav className="ep3-nav">
          {groups.map((g) => (
            <div key={g.title} className="ep3-nav-group">
              <p className="ep3-hide-compact">{g.title}</p>
              {g.items.map((item) => (
                <button key={item.id} type="button" data-tour={"tab-" + item.id} onClick={() => setTab(item.id)} title={item.label} aria-label={item.label}
                  aria-current={tab === item.id ? "page" : undefined}>
                  <Icon name={item.icon} size={17} />
                  <span className="ep3-hide-compact">{item.label}</span>
                  {item.badge ? <em>{item.badge}</em> : null}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="ep3-rail-foot">
          <a href={base} target="_blank" rel="noopener noreferrer" data-tour="view-site"><Icon name="arrow-up-right" size={16} /><span className="ep3-hide-compact">View site</span></a>
          <button type="button" onClick={signOut}><Icon name="logout" size={16} /><span className="ep3-hide-compact">Sign out</span></button>
        </div>
      </aside>

      <div className="ep3-main">
        <header className="ep3-top">
          <div className="ep3-crumbs">
            <button type="button" className="ep3-icon-btn ep3-mobile-only" aria-label="Open navigation" onClick={() => setPalette(true)}><Icon name="menu" size={18} /></button>
            <span className="ep3-muted">{groups.find((g) => g.items.some((i) => i.id === tab))?.title ?? "Workspace"}</span>
            <span aria-hidden="true" className="ep3-muted">/</span>
            <h1>{active?.label ?? tab}</h1>
          </div>
          <div className="ep3-top-actions">
            {tab === "overview" && (
              <select className="ep3-select" aria-label="Date range" value={days} onChange={(e) => setDays(Number(e.target.value))}>
                {[7, 14, 30, 90, 3650].map((d) => <option key={d} value={d}>{d === 3650 ? "All time" : `Last ${d} days`}</option>)}
              </select>
            )}
            <div className="ep3-seg" role="group" aria-label="Workspace mode" title="Simple hides advanced sections; Pro shows everything">
              <button type="button" aria-pressed={mode === "simple"} onClick={() => changeMode("simple")}>Simple</button>
              <button type="button" aria-pressed={mode === "pro"} onClick={() => changeMode("pro")}>Pro</button>
            </div>
            <button type="button" className="ep3-icon-btn" aria-pressed={dark} aria-label={dark ? "Light theme" : "Dark theme"} onClick={() => setDark((x) => !x)}><Icon name="sun" size={16} /></button>
            <button type="button" className="ep3-icon-btn" aria-label="Help and tour" onClick={() => setTourOpen(true)}><Icon name="info" size={16} /></button>
            <a href={base} target="_blank" rel="noopener noreferrer" className="ep3-btn ep3-btn-primary ep3-hide-mobile"><Icon name="arrow-up-right" size={14} />View site</a>
          </div>
        </header>
        <CommandPalette open={palette} onClose={() => setPalette(false)} commands={commands} />
        <Guide kind={guide} onClose={() => setGuide(null)} />
        <Tour open={tourOpen} onClose={() => setTourOpen(false)} />
        <div className="ep3-content">
          {isSuper && tab === "overview" && <NextSteps go={(t) => setTab(t as Tab)} openGuide={setGuide} startTour={() => setTourOpen(true)} />}
          {isSuper && <UpdateBanner />}
          {canSee("overview") && tab === "overview" && <Overview analytics={analytics} anomalies={anomalies} base={base} showLeads={canSeeLeads} canAsk={isSuper} />}
          {tab === "leads" && canSeeLeads && <LeadsTable leads={leads} setLeads={setLeads} base={base} locale={locale} />}
          {tab === "booking" && canSee("booking") && <BookingCard />}
          {tab === "marketplace" && <MarketplacePanel locale={locale} />}
          {tab === "pages" && <PagesPanel locale={locale} />}
          {tab === "menu" && <MenuPanel />}
          {tab === "blog" && <BlogPanel locale={locale} />}
          {tab === "collections" && <CollectionsPanel isSuper={isSuper} />}
          {tab === "forms" && <FormsPanel />}
          {tab === "media" && <MediaPanel />}
          {canSee("appearance") && tab === "appearance" && <ThemePanel />}
          {canSee("copilot") && tab === "copilot" && <CopilotPanel locale={locale} />}
          {tab === "seo" && <SeoPanel />}
          {tab === "newsletter" && <NewsletterPanel />}
          {tab === "courses" && <CoursesPanel />}
          {canSee("ai") && tab === "ai" && <AiPanel />}
          {tab === "help" && <HelpPanel />}
          {canSee("site") && tab === "site" && <SitePanel />}
          {tab === "activity" && canSee("activity") && <Activity events={events} />}
          {tab === "developer" && isSuper && <DeveloperPanel />}
          {tab === "sites" && isSuper && <SitesPanel />}
          {tab === "settings" && <Settings isSuper={isSuper} channels={channels} adminUsers={adminUsers} />}
          {tab === "audit" && isSuper && <AuditTab audit={audit} />}
        </div>
      </div>
    </div>
  );
}

function Kpi({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="card p-5">
      <p className="text-sm text-ink-soft">{label}</p>
      <p className="mt-1 font-display text-2xl font-extrabold text-brand">{value}</p>
    </div>
  );
}

function Overview({ analytics: a, anomalies = [], base = "", showLeads, canAsk }: {
  analytics: ReturnType<typeof computeAnalytics>;
  anomalies?: { label: string; severity: "warn" }[];
  base?: string;
  showLeads: boolean;
  canAsk: boolean;
}) {
  const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
  const [q, setQ] = useState("");
  const [answer, setAnswer] = useState("");
  const [asking, setAsking] = useState(false);
  async function ask() {
    if (!q.trim()) return;
    setAsking(true);
    setAnswer("");
    try {
      const r = await fetch("/api/admin/ai/analytics", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: q }) });
      const d = await r.json();
      setAnswer(r.ok ? d.answer : d.error || "Couldn't answer that.");
    } finally {
      setAsking(false);
    }
  }
  return (
    <div className="space-y-6">
      {anomalies.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-amber-800"><Icon name="shield" size={16} /> Heads up</p>
          <ul className="mt-1.5 space-y-1 text-sm text-amber-900">
            {anomalies.map((an, i) => <li key={i}>• {an.label}</li>)}
          </ul>
        </div>
      )}
      <div className="flex justify-end">
        <Link href={`${base}/admin/report`} className="btn-secondary py-1.5 text-sm"><Icon name="download" size={14} /> Report (PDF)</Link>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {showLeads && <Kpi label="Leads" value={a.kpis.leads} />}
        <Kpi label="Sessions" value={a.kpis.sessions} />
        <Kpi label="Page views" value={a.kpis.pageviews} />
        {showLeads && <Kpi label="Conversion" value={pct(a.kpis.conversionRate)} />}
      </div>

      {canAsk && <div className="card p-5">
        <div className="flex items-center gap-2">
          <Icon name="star" size={16} className="text-accent-dark" />
          <span className="text-sm font-semibold text-brand">Ask about your data</span>
        </div>
        <div className="mt-3 flex gap-2">
          <input className="field" placeholder="e.g. Which page drives the most leads?" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && ask()} />
          <button onClick={ask} disabled={asking || !q.trim()} className="btn-primary py-2 text-sm">{asking ? "…" : "Ask"}</button>
        </div>
        {answer && <p className="mt-3 whitespace-pre-wrap rounded-lg bg-sand p-3 text-sm text-ink">{answer}</p>}
      </div>}

      {/* Traffic — driven by pageviews, so the dashboard is alive even with no leads yet. */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="card p-6">
          <h3 className="mb-4 font-display font-semibold text-brand">Page views over time</h3>
          {hasVals(a.pageviewsByDay) ? (
            <TimeBars items={a.pageviewsByDay.map((d) => ({ label: d.key.slice(5), value: d.value }))} />
          ) : (
            <EmptyNote>No traffic in this period yet — views show up here as visitors arrive.</EmptyNote>
          )}
        </div>
        <div className="card p-6">
          <h3 className="mb-4 font-display font-semibold text-brand">Top pages</h3>
          {hasVals(a.topPages) ? (
            <BarList items={a.topPages.map((s) => ({ label: s.key || "/", value: s.value, valueLabel: String(s.value) }))} />
          ) : (
            <EmptyNote>No page views recorded yet.</EmptyNote>
          )}
        </div>
      </div>

      {showLeads && <>
      <div className="card p-6">
        <h3 className="mb-4 font-display font-semibold text-brand">Leads over time</h3>
        {hasVals(a.leadsByDay) ? (
          <TimeBars items={a.leadsByDay.map((d) => ({ label: d.key.slice(5), value: d.value }))} />
        ) : (
          <EmptyNote>No leads yet. When someone submits a form, it appears here.</EmptyNote>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="card p-6">
          <h3 className="mb-4 font-display font-semibold text-brand">By status</h3>
          {hasVals(a.leadsByStatus) ? (
            <Donut
              centerLabel={String(a.kpis.leads)}
              centerSub="leads"
              segments={a.leadsByStatus.map((s, i) => ({
                label: STATUS_LABEL[s.key as LeadStatus] ?? s.key,
                value: s.value,
                valueLabel: String(s.value),
                color: PALETTE[i % PALETTE.length],
              }))}
            />
          ) : (
            <EmptyNote>No leads yet.</EmptyNote>
          )}
        </div>
        <div className="card p-6">
          <h3 className="mb-4 font-display font-semibold text-brand">By project type</h3>
          {hasVals(a.leadsByProjectType) ? (
            <BarList
              items={a.leadsByProjectType.map((s) => ({
                label: s.key.replace(/_/g, " "),
                value: s.value,
                valueLabel: String(s.value),
              }))}
            />
          ) : (
            <EmptyNote>No leads yet.</EmptyNote>
          )}
        </div>
        <div className="card p-6">
          <h3 className="mb-4 font-display font-semibold text-brand">Top cities</h3>
          {hasVals(a.leadsByCity) ? (
            <BarList
              items={a.leadsByCity.slice(0, 6).map((s) => ({ label: s.key, value: s.value, valueLabel: String(s.value) }))}
            />
          ) : (
            <EmptyNote>No leads yet.</EmptyNote>
          )}
        </div>
      </div>
      </>}
    </div>
  );
}

/** True when a chart series has at least one non-zero value. */
function hasVals(items: { value: number }[]): boolean {
  return items.some((x) => x.value > 0);
}

/** Friendly placeholder shown in a chart card when there's no data yet — so an
 *  empty dashboard reads as "nothing has happened yet", not "this is broken". */
function EmptyNote({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-28 items-center justify-center rounded-lg bg-sand px-4 text-center text-sm text-ink-soft">
      {children}
    </div>
  );
}

function LeadsTable({
  leads,
  setLeads,
  base,
  locale,
}: {
  leads: Lead[];
  setLeads: (l: Lead[]) => void;
  base: string;
  locale: Locale;
}) {
  const ui = useAdminUI();
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | LeadStatus>("all");

  const shown = leads.filter((l) => {
    if (statusFilter !== "all" && l.status !== statusFilter) return false;
    if (!q) return true;
    const hay = `${l.name} ${l.email} ${l.phone} ${l.city} ${l.projectType}`.toLowerCase();
    return hay.includes(q.toLowerCase());
  });

  async function setStatus(id: string, status: LeadStatus) {
    setLeads(leads.map((l) => (l.id === id ? { ...l, status } : l)));
    await fetch(`/api/leads/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
  }

  async function remove(id: string) {
    if (!(await ui.confirm({ title: "Delete lead?", message: "This enquiry will be permanently removed.", confirmLabel: "Delete", danger: true }))) return;
    setLeads(leads.filter((l) => l.id !== id));
    await fetch(`/api/leads/${id}`, { method: "DELETE" });
    ui.toast("Lead deleted", "success");
  }

  function exportCsv() {
    const headers = ["Date", "Name", "Email", "Phone", "City", "Project", "Budget", "Timeline", "Status"];
    const rows = shown.map((l) => [
      l.createdAt,
      l.name,
      l.email,
      l.phone,
      l.city,
      l.projectType,
      l.budget ?? "",
      l.timeline ?? "",
      l.status,
    ]);
    const csv = [headers, ...rows]
      .map((row) => row.map(csvTextCell).join(","))
      .join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "leads.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <input className="field max-w-xs" placeholder="Search leads…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select
          className="field max-w-[150px]"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as LeadStatus | "all")}
        >
          <option value="all">All statuses</option>
          {LEAD_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        <button onClick={exportCsv} className="btn-secondary py-2 text-sm">
          <Icon name="download" size={16} />
          CSV
        </button>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-line text-left text-xs uppercase text-ink-soft">
            <tr>
              <th scope="col" className="px-4 py-3">Name</th>
              <th scope="col" className="px-4 py-3">Project</th>
              <th scope="col" className="px-4 py-3">City</th>
              <th scope="col" className="px-4 py-3">Received</th>
              <th scope="col" className="px-4 py-3">Status</th>
              <th scope="col" className="px-4 py-3"></th>
            </tr>
          </thead>
          <tbody>
            {shown.map((l) => (
              <tr key={l.id} className="border-b border-line last:border-0 hover:bg-sand/50">
                <td className="px-4 py-3">
                  <Link href={`${base}/admin/leads/${l.id}`} className="font-semibold text-brand hover:underline">
                    {!l.read && <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-accent" />}
                    {l.name}
                  </Link>
                  <p className="text-xs text-ink-soft">{l.phone}</p>
                </td>
                <td className="px-4 py-3 capitalize">{l.projectType.replace(/_/g, " ")}</td>
                <td className="px-4 py-3">{l.city || "—"}</td>
                <td className="px-4 py-3 text-ink-soft">
                  {new Date(l.createdAt).toLocaleDateString(locale === "fr" ? "fr-CA" : "en-CA")}
                </td>
                <td className="px-4 py-3">
                  <select
                    className="rounded-lg border border-line bg-white px-2 py-1 text-xs"
                    value={l.status}
                    onChange={(e) => setStatus(l.id, e.target.value as LeadStatus)}
                  >
                    {LEAD_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {STATUS_LABEL[s]}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-4 py-3 text-right">
                  <button onClick={() => remove(l.id)} className="text-ink-soft hover:text-red-600" title="Delete">
                    <Icon name="trash" size={16} />
                  </button>
                </td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-ink-soft">
                  No leads found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Activity({ events }: { events: SiteEvent[] }) {
  return (
    <div className="card overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="border-b border-line text-left text-xs uppercase text-ink-soft">
          <tr>
            <th scope="col" className="px-4 py-3">Type</th>
            <th scope="col" className="px-4 py-3">Path</th>
            <th scope="col" className="px-4 py-3">Locale</th>
            <th scope="col" className="px-4 py-3">When</th>
          </tr>
        </thead>
        <tbody>
          {events.slice(0, 100).map((e) => (
            <tr key={e.id} className="border-b border-line last:border-0">
              <td className="px-4 py-2.5 font-medium">{e.type}</td>
              <td className="px-4 py-2.5 text-ink-soft">{e.path}</td>
              <td className="px-4 py-2.5">{e.locale}</td>
              <td className="px-4 py-2.5 text-ink-soft">{new Date(e.createdAt).toLocaleString()}</td>
            </tr>
          ))}
          {events.length === 0 && (
            <tr>
              <td colSpan={4} className="px-4 py-10 text-center text-ink-soft">
                No activity yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function Settings({
  isSuper,
  channels,
  adminUsers,
}: {
  isSuper: boolean;
  channels: NotificationChannels;
  adminUsers: AdminUser[];
}) {
  const ui = useAdminUI();
  const [pw, setPw] = useState("");
  const [currentPw,setCurrentPw]=useState("");
  const [msg, setMsg] = useState("");
  const [users, setUsers] = useState<AdminUser[]>(adminUsers);
  const [uLabel, setULabel] = useState("");
  const [uPass, setUPass] = useState("");
  // Owner-only security: login username + custom admin URL.
  const [ownerName, setOwnerName] = useState("");
  const [adminPath, setAdminPath] = useState("admin");
  const [clientMode, setClientMode] = useState(false);
  const [secMsg, setSecMsg] = useState("");
  useEffect(() => {
    if (!isSuper) return;
    fetch("/api/admin/security").then((r) => (r.ok ? r.json() : null)).then((d) => { if (d) { setOwnerName(d.ownerUsername || ""); setAdminPath(d.adminPath || "admin"); setClientMode(!!d.clientMode); } }).catch(() => {});
  }, [isSuper]);
  async function saveSecurity(payload: Record<string, string | boolean>, ok: string) {
    const res = await fetch("/api/admin/security", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    const d = await res.json().catch(() => ({}));
    if (res.ok) { if (d.adminPath) setAdminPath(d.adminPath); setSecMsg(ok); } else setSecMsg(d.error || "Failed.");
  }

  async function manageUsers(payload: Record<string, string>) {
    const res = await fetch("/api/admin/users", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    if (res.ok) setUsers((await res.json()).users);
  }

  async function changePw(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/admin/password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ current:currentPw, next:pw }),
    });
    setMsg(res.ok ? "Password updated." : "Failed to update password.");
    setPw(""); setCurrentPw("");
  }

  const channelList: [string, boolean][] = [
    ["Email (Resend)", channels.email],
    ["Telegram", channels.telegram],
    ["SMS (Twilio)", channels.sms],
    ["WhatsApp (Twilio)", channels.whatsapp],
    ["CRM webhook", channels.crm],
  ];

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {isSuper && <div className="card p-6">
        <h3 className="font-display font-semibold text-brand">Change admin password</h3>
        <form onSubmit={changePw} className="mt-4">
          <input type="password" className="field mb-2" aria-label="Current password" placeholder="Current password" autoComplete="current-password" value={currentPw} onChange={e=>setCurrentPw(e.target.value)} required/>
          <input
            type="password"
            className="field"
            placeholder="New password (12+ characters)" minLength={12} required autoComplete="new-password"
            value={pw}
            onChange={(e) => setPw(e.target.value)}
          />
          <PasswordMeter value={pw} />
          <button type="submit" className="btn-primary mt-3" disabled={!passwordChecks(pw).every((c) => !c.required || c.ok)}>
            Update password
          </button>
          {msg && <p className="mt-3 text-sm text-ink-soft">{msg}</p>}
        </form>
      </div>}

      {isSuper && (
        <div className="card p-6">
          <h3 className="font-display font-semibold text-brand">Sign-in &amp; admin URL</h3>
          <label className="mt-4 block">
            <span className="mb-1 block text-sm font-medium text-ink">Owner username <span className="font-normal text-ink-soft">(optional)</span></span>
            <div className="flex gap-2">
              <input className="field" placeholder="e.g. owner" value={ownerName} onChange={(e) => setOwnerName(e.target.value)} />
              <button type="button" onClick={() => saveSecurity({ ownerUsername: ownerName }, "Username saved.")} className="btn-secondary shrink-0">Save</button>
            </div>
            <span className="mt-1 block text-xs text-ink-soft">A username to sign in with. You can always sign in with just your password too.</span>
          </label>
          <label className="mt-4 block">
            <span className="mb-1 block text-sm font-medium text-ink">Admin URL path</span>
            <div className="flex items-center gap-2">
              <span className="text-sm text-ink-soft">/{"{lang}"}/</span>
              <input className="field" placeholder="admin" value={adminPath} onChange={(e) => setAdminPath(e.target.value.replace(/[^a-z0-9/-]/gi, "-").toLowerCase())} />
              <button
                type="button"
                onClick={async () => { if (await ui.confirm({ title: "Change the admin URL?", message: `The admin will move to /${adminPath}. The default /admin will stop working. Write the new address down — if you forget it, recovery needs KV/env access.`, confirmLabel: "Change URL" })) saveSecurity({ adminPath }, `Admin is now at /${adminPath}. Bookmark it.`); }}
                className="btn-secondary shrink-0"
              >Save</button>
            </div>
            <span className="mt-1 block text-xs text-ink-soft">Move the admin off the guessable default. Recovery escape hatch: set the <code>ADMIN_PATH</code> env var. Reserved words (blog, search, api…) aren&apos;t allowed.</span>
          </label>
          <label className="mt-4 flex items-start gap-2.5">
            <input type="checkbox" className="mt-0.5" checked={clientMode} onChange={(e) => { setClientMode(e.target.checked); saveSecurity({ clientMode: e.target.checked }, e.target.checked ? "Client-ready mode on — the admin opens in Simple for everyone." : "Client-ready mode off."); }} />
            <span className="text-sm text-ink"><span className="font-medium">Client-ready mode</span><span className="mt-0.5 block text-xs text-ink-soft">The admin opens in the clean Simple workspace by default for everyone (each person can still switch to Pro). Ideal for a site you hand to a client.</span></span>
          </label>
          <div className="mt-4 border-t border-line pt-4">
            <button
              type="button"
              onClick={async () => { if (await ui.confirm({ title: "Sign out everywhere?", message: "Every signed-in session (yours and any team member's) is ended immediately. You'll need to sign in again.", confirmLabel: "Sign out everywhere" })) { await fetch("/api/admin/security", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "logout-everywhere" }) }); window.location.reload(); } }}
              className="btn-secondary text-sm text-red-600"
            ><Icon name="logout" size={14} /> Sign out everywhere</button>
            <span className="mt-1 block text-xs text-ink-soft">Ends all active sessions — use if a device is lost or a team member leaves.</span>
          </div>
          {secMsg && <p className="mt-3 text-sm font-medium text-accent-dark">{secMsg}</p>}
        </div>
      )}

      <div className="card p-6">
        <h3 className="font-display font-semibold text-brand">Lead notifications</h3>
        <ul className="mt-4 space-y-2 text-sm">
          {channelList.map(([label, on]) => (
            <li key={label} className="flex items-center justify-between border-b border-line pb-2 last:border-0">
              <span>{label}</span>
              <span className={on ? "font-semibold text-accent-dark" : "text-ink-soft"}>
                {on ? "Active" : "Not set up"}
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-ink-soft">
          Configure via environment variables (RESEND_API_KEY, TELEGRAM_*, TWILIO_*, CRM_WEBHOOK_URL).
        </p>
      </div>

      {/* Any admin (owner or team member) can manage their OWN 2FA. */}
      <TwoFactorCard />
      {isSuper && <BackupCard />}
      {isSuper && <TemplateCard />}

      {isSuper && (
        <div className="card p-6 lg:col-span-2">
          <h3 className="font-display font-semibold text-brand">Admin users</h3>
          <ul className="mt-4 space-y-2 text-sm">
            {users.map((u) => (
              <li key={u.id} className="flex items-center justify-between border-b border-line pb-2 last:border-0">
                <span className="flex items-center gap-2">{u.label}{u.has2fa && <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold text-accent-dark">2FA</span>}</span>
                <span className="flex items-center gap-3">
                  <span className="text-ink-soft">{new Date(u.createdAt).toLocaleDateString()}</span>
                  {u.has2fa && <button onClick={() => manageUsers({ action: "reset2fa", id: u.id })} className="text-xs font-semibold text-ink-soft hover:text-brand" title="Turn off this member's 2FA (e.g. they lost their phone)">Reset 2FA</button>}
                  <button onClick={() => manageUsers({ action: "remove", id: u.id })} className="text-xs font-semibold text-red-600">Remove</button>
                </span>
              </li>
            ))}
            {users.length === 0 && <li className="text-ink-soft">No additional admin users.</li>}
          </ul>
          <div className="mt-4 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <input className="field" placeholder="Name (label)" value={uLabel} onChange={(e) => setULabel(e.target.value)} />
            <input type="password" className="field" placeholder="Password" value={uPass} onChange={(e) => setUPass(e.target.value)} autoComplete="new-password" />
            <button
              type="button"
              onClick={() => {
                if (uLabel && uPass.length >= 4) {
                  manageUsers({ action: "add", label: uLabel, password: uPass });
                  setULabel("");
                  setUPass("");
                }
              }}
              className="btn-secondary"
            >
              Add admin user
            </button>
          </div>
        </div>
      )}

      {/* Super-only: per-admin tab permissions */}
      {isSuper && (
        <div className="lg:col-span-2">
            <TabPermissionsCard tabIds={ALL_TAB_IDS.filter(tab => !OWNER_ONLY_TABS.includes(tab))} />
        </div>
      )}
    </div>
  );
}

/** Owner-only: enable/disable TOTP two-factor auth. Enrollment shows the secret
 *  to type into an authenticator app, then confirms with a live code. */
function TwoFactorCard() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState("");
  const [recovery, setRecovery] = useState<string[] | null>(null);

  useEffect(() => {
    fetch("/api/admin/2fa").then((r) => r.json()).then((d) => setEnabled(!!d.enabled)).catch(() => setEnabled(false));
  }, []);

  async function call(action: string, extra: Record<string, string> = {}) {
    const res = await fetch("/api/admin/2fa", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...extra }),
    });
    return { ok: res.ok, data: await res.json().catch(() => ({})) };
  }

  async function begin() {
    setMsg("");
    const { data } = await call("start");
    if (data.secret) setSetup(data);
  }
  async function confirm() {
    setMsg("");
    const { data } = await call("confirm", { code });
    if (data.ok) {
      setEnabled(true);
      setSetup(null);
      setCode("");
      setRecovery(Array.isArray(data.recoveryCodes) ? data.recoveryCodes : null);
      setMsg("Two-factor authentication is on. Save your recovery codes now: they are shown only once.");
    } else {
      setMsg("That code didn't match. Try the current one.");
    }
  }
  async function regenerate() {
    const otp = window.prompt("Current authenticator code");
    if (!otp) return;
    const { ok, data } = await call("recovery", { code: otp });
    if (ok && Array.isArray(data.recoveryCodes)) { setRecovery(data.recoveryCodes); setMsg("New recovery codes generated. Older codes no longer work."); }
    else setMsg(data.error || "Could not generate recovery codes.");
  }
  async function disable() {
    const otp=window.prompt("Current authenticator code"); if (!otp) return;
    const {ok,data}=await call("disable",{code:otp});
    if(ok){setEnabled(false);setMsg("Two-factor authentication turned off.");} else setMsg(data.error||"Could not disable 2FA.");
  }

  return (
    <div className="card p-6 lg:col-span-2">
      <div className="flex items-center justify-between">
        <h3 className="font-display font-semibold text-brand">Two-factor authentication</h3>
        <span className={enabled ? "text-sm font-semibold text-accent-dark" : "text-sm text-ink-soft"}>
          {enabled == null ? "…" : enabled ? "On" : "Off"}
        </span>
      </div>
      <p className="mt-1 text-sm text-ink-soft">
        Add a one-time code from an authenticator app on top of your password. Owner account only.
      </p>

      {enabled && !setup && (
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={disable} className="btn-secondary">Turn off 2FA</button>
          <button type="button" onClick={regenerate} className="btn-secondary">New recovery codes</button>
        </div>
      )}
      {recovery && (
        <div className="mt-4 rounded-lg border border-line p-4">
          <p className="text-sm font-medium">Recovery codes (single use, shown once)</p>
          <pre className="mt-2 grid grid-cols-2 gap-1 font-mono text-sm">{recovery.join("\n")}</pre>
          <button type="button" onClick={() => setRecovery(null)} className="btn-secondary mt-3">I saved them</button>
        </div>
      )}

      {!enabled && !setup && (
        <button type="button" onClick={begin} className="btn-primary mt-4">
          Set up 2FA
        </button>
      )}

      {setup && (
        <div className="mt-4 rounded-lg border border-line p-4">
          <p className="text-sm text-ink-soft">1. In your authenticator app, add a manual key:</p>
          <code className="mt-1 block break-all rounded bg-surface-soft px-3 py-2 font-mono text-sm tracking-wider">{setup.secret}</code>
          <p className="mt-3 text-sm text-ink-soft">2. Enter the 6-digit code it shows:</p>
          <div className="mt-2 flex gap-2">
            <input inputMode="numeric" maxLength={6} className="field tracking-[0.3em]" placeholder="000000" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
            <button type="button" onClick={confirm} className="btn-primary shrink-0">Verify &amp; enable</button>
          </div>
        </div>
      )}

      {msg && <p className="mt-3 text-sm text-ink-soft">{msg}</p>}
    </div>
  );
}

/** Owner-only: download a full JSON backup, or restore from one. */
function BackupCard() {
  const ui = useAdminUI();
  const [restoring, setRestoring] = useState(false);
  const [archives, setArchives] = useState<string[] | null>(null);

  async function loadArchives() {
    const res = await fetch("/api/admin/backup?archives=1", { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    setArchives(Array.isArray(data.archives) ? data.archives : []);
  }
  async function restoreArchive(key: string) {
    if (!(await ui.confirm({ title: "Restore this archive?", message: "Documents in the archive overwrite the matching ones on your site. Media files are not changed.", danger: true, confirmLabel: "Restore" }))) return;
    setRestoring(true);
    const res = await fetch("/api/admin/backup?restoreArchive=" + encodeURIComponent(key), { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (res.ok) ui.toast(`Restored ${data.restored} document(s). Reload to see changes.`, "success");
    else ui.toast(data.error || "Restore failed", "error");
    setRestoring(false);
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!(await ui.confirm({ title: "Restore this backup?", message: "Documents in the file overwrite the matching ones on your site. This can't be undone — download a fresh backup first if unsure.", danger: true, confirmLabel: "Restore" }))) return;
    setRestoring(true);
    try {
      const json = JSON.parse(await file.text());
      const res = await fetch("/api/admin/backup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(json) });
      const data = await res.json().catch(() => ({}));
      if (res.ok) ui.toast(`Restored ${data.restored} document(s). Reload to see changes.`, "success");
      else ui.toast(data.error || "Restore failed", "error");
    } catch {
      ui.toast("That doesn't look like a valid backup file.", "error");
    }
    setRestoring(false);
  }

  return (
    <div className="card p-6 lg:col-span-2" id="ep-backup-card">
      <h3 className="font-display font-semibold text-brand">Backup &amp; restore</h3>
      <p className="mt-1 text-sm text-ink-soft">
        Export every document — pages, posts, collections, forms, leads, settings — as one JSON file. Restore it here or on another EdgePress site. <span className="text-ink-soft">(Media files in R2 aren&apos;t included.)</span>
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- API file download, not a page */}
        <a href="/api/admin/backup" className="btn-primary">Download backup</a>
        <label className={`btn-secondary cursor-pointer ${restoring ? "opacity-60" : ""}`}>
          {restoring ? "Restoring…" : "Restore from file"}
          <input type="file" accept="application/json,.json" className="hidden" onChange={onFile} disabled={restoring} />
        </label>
        <button type="button" className="btn-secondary" disabled={restoring} onClick={loadArchives}>Restore from archive</button>
      </div>
      {archives && (archives.length ? (
        <ul className="mt-3 divide-y divide-line text-sm">
          {archives.map((k) => (
            <li key={k} className="flex items-center justify-between gap-3 py-2">
              <code className="truncate">{k.replace("backups/", "")}</code>
              <button type="button" className="btn-secondary" disabled={restoring} onClick={() => restoreArchive(k)}>Restore</button>
            </li>
          ))}
        </ul>
      ) : <p className="mt-3 text-sm text-ink-soft">No daily archives yet. The first one is made overnight.</p>)}
    </div>
  );
}

function TemplateCard() {
  const ui = useAdminUI();
  const [busy, setBusy] = useState(false);
  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!(await ui.confirm({ title: "Apply this template?", message: "The template's theme, menus, brand settings and pages are applied to this site (pages with the same id are overwritten). Your contact info, leads and users are untouched.", danger: true, confirmLabel: "Apply template" }))) return;
    setBusy(true);
    try {
      const json = JSON.parse(await file.text());
      const res = await fetch("/api/admin/template", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(json) });
      const data = await res.json().catch(() => ({}));
      if (res.ok) ui.toast(`Template applied — ${data.pages} page(s). Reload to see it.`, "success");
      else ui.toast(data.error || "Import failed", "error");
    } catch {
      ui.toast("That doesn't look like a valid template file.", "error");
    }
    setBusy(false);
  }
  return (
    <div className="card p-6 lg:col-span-2">
      <h3 className="font-display font-semibold text-brand">Site template (starter kit)</h3>
      <p className="mt-1 text-sm text-ink-soft">
        Save this site&apos;s <strong>design + structure</strong> (theme, menus, pages, brand) as a reusable template, then apply it to a new client site to start fast. Business-specific contact info, leads and users are never included.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- API file download, not a page */}
        <a href="/api/admin/template" className="btn-primary">Download template</a>
        <label className={`btn-secondary cursor-pointer ${busy ? "opacity-60" : ""}`}>
          {busy ? "Applying…" : "Apply a template"}
          <input type="file" accept="application/json,.json" className="hidden" onChange={onFile} disabled={busy} />
        </label>
      </div>
    </div>
  );
}

function AuditTab({ audit }: { audit: AuditEntry[] }) {
  return (
    <div className="card overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="border-b border-line text-left text-xs uppercase text-ink-soft">
          <tr>
            <th scope="col" className="px-4 py-3">Action</th>
            <th scope="col" className="px-4 py-3">Role</th>
            <th scope="col" className="px-4 py-3">Detail</th>
            <th scope="col" className="px-4 py-3">When</th>
          </tr>
        </thead>
        <tbody>
          {audit.map((e) => (
            <tr key={e.id} className="border-b border-line last:border-0">
              <td className="px-4 py-2.5 font-medium">{e.action}</td>
              <td className="px-4 py-2.5">{e.role ?? "—"}</td>
              <td className="px-4 py-2.5 text-ink-soft">{e.detail ?? "—"}</td>
              <td className="px-4 py-2.5 text-ink-soft">{new Date(e.createdAt).toLocaleString()}</td>
            </tr>
          ))}
          {audit.length === 0 && (
            <tr>
              <td colSpan={4} className="px-4 py-10 text-center text-ink-soft">
                No audit entries.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/** Quiet owner-only banner when a newer EdgePress release exists (daily-
 *  cached check against the upstream repo — see lib/update-check.ts). */
function UpdateBanner() {
  const [info, setInfo] = useState<{ current: string; latest: string | null; url: string | null; updateAvailable: boolean } | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const storedDismissal = useSyncExternalStore(subscribeToStorage, getStoredUpdateDismissal, () => false);

  useEffect(() => {
    fetch("/api/admin/update").then(async (r) => r.ok && setInfo(await r.json())).catch(() => {});
  }, []);

  if (!info?.updateAvailable || dismissed || storedDismissal) return null;
  return (
    <div className="mb-5 flex flex-wrap items-center gap-3 rounded-lg border border-accent/30 bg-accent-soft px-4 py-2.5 text-sm">
      <span className="font-semibold text-accent-dark">EdgePress {info.latest} is available</span>
      <span className="text-ink-soft">— you&apos;re on v{info.current}.</span>
      {info.url && (
        <a href={info.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-accent-dark underline underline-offset-2">
          See what&apos;s new
        </a>
      )}
      <span className="text-xs text-ink-soft">Upgrade: run <code className="rounded bg-white/70 px-1">edgepress.ps1</code> (or <code className="rounded bg-white/70 px-1">install.sh</code>) and choose Update</span>
      <button
        onClick={() => { setDismissed(true); try { sessionStorage.setItem("ep-update-dismissed", "1"); } catch {} }}
        className="ml-auto text-xs font-semibold text-ink-soft hover:text-ink"
        aria-label="Dismiss update notice"
      >
        Dismiss
      </button>
    </div>
  );
}
