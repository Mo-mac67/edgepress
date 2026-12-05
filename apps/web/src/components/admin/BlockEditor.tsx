"use client";

import { Icon } from "./AdminIcon";
import { MediaField } from "./MediaField";
import { RichText } from "./RichText";
import { BLOCKS, type Block, type FieldDef } from "@/lib/cms-types";
import { useEffect, useState } from "react";
import type { Locale } from "@/i18n/config";

type Val = Record<string, unknown>;

function FieldInput({
  field,
  value,
  locale,
  onChange,
}: {
  field: FieldDef;
  value: unknown;
  locale: Locale;
  onChange: (v: unknown) => void;
}) {
  if (field.localized) {
    const lv = (value as Record<string, string>) ?? { en: "", fr: "" };
    const set = (s: string) => onChange({ ...lv, [locale]: s });
    const cur = lv[locale] ?? "";
    if (field.type === "textarea")
      return <textarea className="field min-h-[80px]" value={cur} onChange={(e) => set(e.target.value)} />;
    if (field.type === "richtext")
      return <RichText key={locale} value={cur} onChange={set} locale={locale} />;
    return <input className="field" value={cur} onChange={(e) => set(e.target.value)} />;
  }

  if (field.source === "forms") return <FormPicker value={(value as string) ?? ""} onChange={onChange} />;
  switch (field.type) {
    case "image":
      return <MediaField value={(value as string) ?? ""} onChange={onChange} />;
    case "textarea":
      return <textarea className="field min-h-[80px]" value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} />;
    case "select":
      return (
        <select className="field" value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)}>
          {field.options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    case "toggle":
      return (
        <label className="inline-flex cursor-pointer items-center gap-2">
          <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} />
          <span className="text-sm text-ink-soft">Yes</span>
        </label>
      );
    case "list":
      return <ListField field={field} value={(value as Val[]) ?? []} locale={locale} onChange={onChange} />;
    default:
      return <input className="field" value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} />;
  }
}

/** Chooses one of the forms built in Forms (the Form block). */
function FormPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [forms, setForms] = useState<{ slug: string; name: string }[] | null>(null);
  const [denied, setDenied] = useState(false);
  useEffect(() => {
    const c = new AbortController();
    fetch("/api/admin/forms", { signal: c.signal })
      .then(async (r) => { if (!r.ok) { setDenied(true); return; } const d = await r.json(); setForms(Array.isArray(d.forms) ? d.forms : []); })
      .catch(() => { if (!c.signal.aborted) setDenied(true); });
    return () => c.abort();
  }, []);
  // Without access to Forms, the form's address can still be typed.
  if (denied) return <input className="field" dir="ltr" placeholder="contact-us" value={value} onChange={(e) => onChange(e.target.value.trim())} />;
  if (forms && forms.length === 0) return <p className="text-sm text-ink-soft">No forms yet. Build one in Forms first.</p>;
  return (
    <select className="field" value={value} onChange={(e) => onChange(e.target.value)} disabled={!forms}>
      <option value="">{forms ? "Choose a form…" : "Loading…"}</option>
      {forms?.map((f) => <option key={f.slug} value={f.slug}>{f.name}</option>)}
      {value && forms && !forms.some((f) => f.slug === value) && <option value={value}>{value} (missing)</option>}
    </select>
  );
}

function ListField({
  field,
  value,
  locale,
  onChange,
}: {
  field: FieldDef;
  value: Val[];
  locale: Locale;
  onChange: (v: Val[]) => void;
}) {
  const itemFields = field.itemFields ?? [];
  const newItem = (): Val => {
    const o: Val = {};
    for (const f of itemFields) o[f.key] = f.localized ? { en: "", fr: "" } : f.type === "toggle" ? false : "";
    return o;
  };
  const update = (i: number, key: string, v: unknown) => {
    const next = value.slice();
    next[i] = { ...next[i], [key]: v };
    onChange(next);
  };
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= value.length) return;
    const next = value.slice();
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };

  return (
    <div className="space-y-3">
      {value.map((item, i) => (
        <div key={i} className="rounded-lg border border-line bg-sand/40 p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-ink-soft">Item {i + 1}</span>
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => move(i, -1)} className="ed-icon" title="Move up" aria-label="Move up"><Icon name="arrow-up" size={14} /></button>
              <button type="button" onClick={() => move(i, 1)} className="ed-icon" title="Move down" aria-label="Move down"><Icon name="arrow-down" size={14} /></button>
              <button type="button" onClick={() => onChange(value.filter((_, k) => k !== i))} className="ed-icon ed-danger" title="Remove" aria-label="Remove"><Icon name="trash" size={14} /></button>
            </div>
          </div>
          <div className="grid gap-2">
            {itemFields.map((f) => (
              <label key={f.key} className="block">
                <span className="mb-1 block text-xs font-medium text-ink-soft">{f.label}</span>
                <FieldInput field={f} value={item[f.key]} locale={locale} onChange={(v) => update(i, f.key, v)} />
              </label>
            ))}
          </div>
        </div>
      ))}
      <button type="button" onClick={() => onChange([...value, newItem()])} className="btn-secondary py-2 text-sm">
        <Icon name="add" size={15} />
        {field.addLabel ?? "Add item"}
      </button>
    </div>
  );
}

/** The content fields of one block (Properties › Content in the page editor). `onText` reports plain and rich
 *  text edits of a top-level field as they happen, so the canvas can show them before the save. */
export function BlockFields({ block, locale, onChange, onText }: { block: Block; locale: Locale; onChange: (b: Block) => void; onText?: (field: string, value: string, rich: boolean) => void }) {
  const def = BLOCKS[block.type];
  const setField = (f: FieldDef, v: unknown) => {
    onChange({ ...block, data: { ...block.data, [f.key]: v } });
    if (f.localized && (f.type === "text" || f.type === "textarea" || f.type === "richtext") && v && typeof v === "object") onText?.(f.key, String((v as Record<string, string>)[locale] ?? ""), f.type === "richtext");
  };
  return (
    <div className="space-y-3">
      {def.fields.map((f) => (
        <label key={f.key} className="block">
          <span className="mb-1 block text-sm font-medium text-ink">{f.label}</span>
          <FieldInput field={f} value={block.data[f.key]} locale={locale} onChange={(v) => setField(f, v)} />
          {f.help && <span className="mt-1 block text-xs text-ink-soft">{f.help}</span>}
        </label>
      ))}
    </div>
  );
}
