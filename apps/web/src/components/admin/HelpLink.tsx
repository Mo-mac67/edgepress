"use client";

import { Icon } from "./AdminIcon";

const t = (s: string) => s;

/** 4.0: a small "How does this work?" link to one section of Help & guide (opens it, in the admin's language). */
export function HelpLink({ section }: { section: string }) {
  return (
    <a className="inline-flex items-center gap-1 text-xs font-semibold text-ink-soft hover:text-brand" href={`?tab=help#${section}`} data-help-link={section}>
      <Icon name="help" size={14} />{t("How does this work?")}
    </a>
  );
}
