"use client";

import { useMemo, useRef, useState } from "react";
import type { Dictionary } from "@/i18n/dictionaries";

export type PublicField = {
  key: string; label: string; type: "text" | "email" | "tel" | "textarea" | "number" | "select" | "checkbox" | "file";
  required?: boolean; placeholder?: string; options?: string[]; pattern?: string; min?: number; max?: number; step?: number;
  showIf?: { field: string; equals: string };
};

/**
 * A form from Forms, drawn with the site's own styles (3.8 Form block). Same rules as the embed snippet: steps,
 * conditional fields (hidden ones are neither validated nor sent), files as multipart, honeypot.
 */
export function SiteForm({ slug, fields, submitLabel, successMessage, t }: { slug: string; fields: PublicField[]; submitLabel: string; successMessage: string; t: Dictionary["forms"] }) {
  const steps = useMemo(() => [...new Set(fields.map((f) => f.step ?? 1))].sort((a, b) => a - b), [fields]);
  const [step, setStep] = useState(0);
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  const [state, setState] = useState<"idle" | "sending" | "done">("idle");
  const [msg, setMsg] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  const hasFiles = fields.some((f) => f.type === "file");

  const visible = (f: PublicField) => {
    if (!f.showIf) return true;
    const v = values[f.showIf.field];
    return String(v ?? (fields.find((x) => x.key === f.showIf!.field)?.type === "checkbox" ? false : "")) === String(f.showIf.equals);
  };
  const set = (k: string, v: string | boolean) => setValues((s) => ({ ...s, [k]: v }));

  function stepValid(): boolean {
    const el = formRef.current?.querySelector(`[data-step="${step}"]`);
    if (!el) return true;
    for (const i of el.querySelectorAll<HTMLInputElement>("input,select,textarea")) if (!i.disabled && !i.checkValidity()) { i.reportValidity(); return false; }
    return true;
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (step < steps.length - 1) { if (stepValid()) setStep(step + 1); return; }
    setState("sending"); setMsg("");
    const form = e.currentTarget;
    let res: Response | null;
    if (hasFiles) {
      res = await fetch(`/api/forms/${encodeURIComponent(slug)}`, { method: "POST", body: new FormData(form) }).catch(() => null);
    } else {
      const body: Record<string, unknown> = {};
      new FormData(form).forEach((v, k) => { body[k] = v; });
      for (const f of fields) if (f.type === "checkbox" && visible(f)) body[f.key] = values[f.key] === true;
      res = await fetch(`/api/forms/${encodeURIComponent(slug)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    }
    const d = await res?.json().catch(() => ({}));
    if (res?.ok) { setState("done"); setMsg(successMessage || t.thanks); form.reset(); setValues({}); setStep(0); return; }
    setState("idle"); setMsg(d?.error || t.failed);
  }

  if (state === "done") return <p className="rounded-lg bg-accent-soft p-4 text-center font-medium text-accent-dark" role="status">{msg}</p>;

  const input = (f: PublicField) => {
    const common = { name: f.key, required: f.required, id: `f-${slug}-${f.key}`, disabled: !visible(f) };
    const len = { minLength: f.min, maxLength: f.max };
    if (f.type === "textarea") return <textarea {...common} {...len} className="field min-h-[110px]" placeholder={f.placeholder} onChange={(e) => set(f.key, e.target.value)} />;
    if (f.type === "select") return (
      <select {...common} className="field" defaultValue="" onChange={(e) => set(f.key, e.target.value)}>
        <option value="" disabled>{t.choose}</option>
        {(f.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    );
    if (f.type === "file") return <input {...common} type="file" className="field" accept=".png,.jpg,.jpeg,.webp,.gif,.pdf" />;
    const type = f.type === "email" ? "email" : f.type === "tel" ? "tel" : f.type === "number" ? "number" : "text";
    return <input {...common} type={type} className="field" placeholder={f.placeholder} dir={type === "email" || type === "tel" ? "ltr" : undefined}
      {...(type === "number" ? { min: f.min, max: f.max } : len)} pattern={type === "text" || type === "tel" ? f.pattern : undefined}
      onChange={(e) => set(f.key, e.target.value)} />;
  };

  return (
    <form ref={formRef} onSubmit={submit} className="space-y-4 text-start" encType={hasFiles ? "multipart/form-data" : undefined} noValidate={false}>
      {steps.map((s, i) => (
        <div key={s} data-step={i} hidden={i !== step} className="space-y-4">
          {fields.filter((f) => (f.step ?? 1) === s).map((f) => (
            <div key={f.key} hidden={!visible(f)}>
              {f.type === "checkbox" ? (
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name={f.key} required={f.required} disabled={!visible(f)} onChange={(e) => set(f.key, e.target.checked)} /> {f.label}
                </label>
              ) : (
                <label className="block text-sm font-medium text-ink" htmlFor={`f-${slug}-${f.key}`}>{f.label}{f.required ? " *" : ""}</label>
              )}
              {f.type !== "checkbox" && <div className="mt-1">{input(f)}</div>}
            </div>
          ))}
        </div>
      ))}
      <input type="text" name="_hp" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" />
      {msg && <p className="text-sm text-red-600" role="alert">{msg}</p>}
      <div className="flex flex-wrap gap-3">
        {step > 0 && <button type="button" className="btn-secondary" onClick={() => setStep(step - 1)}>{t.back}</button>}
        <button type="submit" className="btn-primary" disabled={state === "sending"}>
          {state === "sending" ? t.sending : step < steps.length - 1 ? t.next : submitLabel}
        </button>
      </div>
    </form>
  );
}
