"use client";

import Link from "next/link";
import { useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Icon, type AdminIconName } from "./AdminIcon";
import { AdminTranslator } from "./AdminTranslator";
import { ADMIN_LANGS, AdminLangContext, isAdminLang, isRtl, translate, type AdminLang } from "./i18n";
import { BrandMark } from "@/components/BrandMark";
import pkg from "../../../package.json";

/* The same Fluent 2 / Azure-portal frame as the dashboard, for admin pages that open on their own URL
   (page and post editors, lead details, the printable report): global header, breadcrumb, title, command bar. */

const subscribe = (cb: () => void) => { window.addEventListener("storage", cb); return () => window.removeEventListener("storage", cb); };
const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };

export function AdminFrame({ base, section, title, icon, commands, editor, children }: {
  base: string; section: string; title: string; icon: AdminIconName; commands?: ReactNode; editor?: boolean; children: ReactNode;
}) {
  const storedLang = useSyncExternalStore(subscribe, () => read("ep-admin-lang"), () => null);
  const storedDark = useSyncExternalStore(subscribe, () => read("ep3-dark"), () => null);
  const [darkOverride, setDarkOverride] = useState<boolean | null>(null);
  const lang: AdminLang = isAdminLang(storedLang) ? storedLang : "en";
  const dark = darkOverride ?? storedDark === "1";
  const t = (s: string) => translate(lang, s);
  const root = useRef<HTMLDivElement>(null);
  const setLang = (l: AdminLang) => { try { localStorage.setItem("ep-admin-lang", l); } catch {} window.location.reload(); };
  return (
    <AdminLangContext.Provider value={lang}>
      <div ref={root} className={`ep3 az-frame ${editor ? "az-frame-editor" : ""} ${dark ? "ep3-dark" : ""}`} dir={isRtl(lang) ? "rtl" : "ltr"} lang={lang}>
        <AdminTranslator lang={lang} root={root} />
        <header className="az-header">
          <Link href={`${base}/admin`} className="az-hbtn" aria-label={t("Home")} title={t("Home")}><Icon name="arrow-left" size={18} /></Link>
          <Link href={`${base}/admin`} className="az-product"><BrandMark size={20} /><b>EdgePress</b><small data-visual-mask>v{pkg.version}</small></Link>
          <span className="az-grow" />
          <div className="az-hactions">
            <select className="az-langsel" aria-label={t("Language")} value={lang} onChange={(e) => setLang(e.target.value as AdminLang)} data-no-translate>
              {ADMIN_LANGS.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
            </select>
            <button type="button" className="az-hbtn" aria-label={t(dark ? "Light theme" : "Dark theme")} onClick={() => { const next = !dark; setDarkOverride(next); try { localStorage.setItem("ep3-dark", next ? "1" : "0"); } catch {} }}><Icon name={dark ? "sun" : "moon"} size={18} /></button>
          </div>
        </header>
        {!editor && (
          <div className="az-pagehead">
            <nav className="az-crumbs" aria-label="Breadcrumb">
              <Link href={`${base}/admin`}>{t("Home")}</Link><Icon name="chevron-right" size={12} /><span>{t(section)}</span>
            </nav>
            <div className="az-title">
              <span className="az-title-icon"><Icon name={icon} size={24} /></span>
              <div><h1>{title}</h1></div>
            </div>
            {commands && <div className="az-cmdbar" role="toolbar" aria-label="Commands">{commands}</div>}
          </div>
        )}
        <div className={editor ? "az-frame-body" : "ep3-content"}>{children}</div>
      </div>
    </AdminLangContext.Provider>
  );
}
