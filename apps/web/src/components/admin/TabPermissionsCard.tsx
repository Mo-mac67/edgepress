"use client";

import { useEffect, useState } from "react";

type StaffPermissions = { id: string; label: string; tabs: string[] };

/** Owner-only controls for the permissions assigned to each staff identity. */
export function TabPermissionsCard({ tabIds, locale = "en" }: { tabIds: string[]; locale?: string }) {
  const fr = locale === "fr";
  const L = {
    title: fr ? "Permissions d'onglets par admin" : "Per-admin tab permissions",
    note: fr
      ? "Sélectionnez les onglets à autoriser. Sans permission, aucun accès. Le super-admin n'est jamais restreint."
      : "Select tabs to grant access. No permissions means no access. The super admin is never restricted.",
    save: fr ? "Enregistrer" : "Save",
    clear: fr ? "Retirer les accès" : "Remove access",
    saved: fr ? "Enregistré." : "Saved.",
    error: fr ? "Échec de l'enregistrement." : "Failed to save.",
  };

  const [admins, setAdmins] = useState<StaffPermissions[]>([]);
  const [draft, setDraft] = useState<Record<string, string[]>>({});
  const [msg, setMsg] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    fetch("/api/admin/tab-permissions")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((data) => {
        setAdmins(data.admins ?? []);
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
  }, []);

  if (!loaded) return null;

  const effective = ({ id, tabs }: StaffPermissions): string[] => draft[id] ?? tabs;

  function toggle(admin: StaffPermissions, tab: string) {
    const cur = effective(admin);
    const next = cur.includes(tab) ? cur.filter((t) => t !== tab) : [...cur, tab];
    setDraft((d) => ({ ...d, [admin.id]: next }));
  }

  async function save(id: string, tabs: string[]) {
    const res = await fetch("/api/admin/tab-permissions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, tabs }),
    });
    if (res.ok) {
      const data = await res.json();
      setAdmins(data.admins ?? []);
      setDraft((d) => {
        const next = { ...d };
        delete next[id];
        return next;
      });
      setMsg((m) => ({ ...m, [id]: L.saved }));
    } else {
      setMsg((m) => ({ ...m, [id]: L.error }));
    }
  }

  return (
    <div className="card p-6">
      <h2 className="font-semibold">{L.title}</h2>
      <p className="mt-1 text-sm text-ink-soft">{L.note}</p>
      <div className="mt-4 space-y-5">
        {admins.map((admin) => {
          const cur = effective(admin);
          return (
            <div key={admin.id} className="rounded-xl border border-line p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold">{admin.label}</span>
              </div>
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5">
                {tabIds.map((tab) => (
                  <label key={tab} className="flex items-center gap-1.5 text-sm">
                    <input
                      type="checkbox"
                      checked={cur.includes(tab)}
                      onChange={() => toggle(admin, tab)}
                    />
                    {tab}
                  </label>
                ))}
              </div>
              <div className="mt-3 flex items-center gap-2">
                <button onClick={() => save(admin.id, cur)} className="btn-primary px-3 py-1.5 text-xs">
                  {L.save}
                </button>
                {cur.length > 0 && (
                  <button onClick={() => save(admin.id, [])} className="btn-secondary px-3 py-1.5 text-xs">
                    {L.clear}
                  </button>
                )}
                {msg[admin.id] && <span className="text-xs text-ink-soft">{msg[admin.id]}</span>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
