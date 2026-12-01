"use client";

import { createContext, useContext } from "react";
import { FA } from "./i18n-fa";

/* Admin interface language. Keys are the English text, so anything untranslated simply stays English.
   Persian ships with a hand-written dictionary; every language (Persian included, for text not in that
   dictionary) is completed once by the site's own AI and stored on the site (see /api/admin/ui-language). */
export const ADMIN_LANGS = [
  { code: "en", name: "English" }, { code: "fa", name: "فارسی", rtl: true }, { code: "ar", name: "العربية", rtl: true },
  { code: "es", name: "Español" }, { code: "fr", name: "Français" }, { code: "de", name: "Deutsch" }, { code: "pt", name: "Português" },
  { code: "tr", name: "Türkçe" }, { code: "ru", name: "Русский" }, { code: "zh", name: "中文（简体）" }, { code: "hi", name: "हिन्दी" }, { code: "ja", name: "日本語" },
] as const;
export type AdminLang = (typeof ADMIN_LANGS)[number]["code"];
export const isRtl = (l: AdminLang) => l === "fa" || l === "ar";
export const isAdminLang = (v: unknown): v is AdminLang => ADMIN_LANGS.some((l) => l.code === v);

/** Dictionaries loaded from the site, per language (filled by AdminTranslator). */
const loaded: Partial<Record<AdminLang, Record<string, string>>> = {};
export function setLoadedDictionary(lang: AdminLang, dict: Record<string, string>) { loaded[lang] = { ...(loaded[lang] ?? {}), ...dict }; }
export function dictionaryFor(lang: AdminLang): Record<string, string> {
  if (lang === "en") return {};
  return lang === "fa" ? { ...(loaded.fa ?? {}), ...FA } : loaded[lang] ?? {};
}


export function translate(lang: AdminLang, text: string, vars?: Record<string, string | number>): string {
  let out = lang === "en" ? text : dictionaryFor(lang)[text] ?? text;
  if (vars) for (const [k, v] of Object.entries(vars)) out = out.replace(`{${k}}`, String(lang === "fa" ? String(v).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[+d]) : v));
  return out;
}

export const AdminLangContext = createContext<AdminLang>("en");
export function useT() {
  const lang = useContext(AdminLangContext);
  return (text: string, vars?: Record<string, string | number>) => translate(lang, text, vars);
}
