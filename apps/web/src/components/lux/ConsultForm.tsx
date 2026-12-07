"use client";

import { useState } from "react";
import { Icon } from "@/components/Icon";
import { track } from "@/lib/track";
import type { Locale } from "@/i18n/config";

/**
 * 4.1.2: the KingsPro "lux" consultation form, kept as it was (used by the quotePage section).
 * Lux consultation form — the v2 Colour-Studio "consult-form" markup
 * (`.form-pair`, bare `<label><input/></label>`, `.ink-cta`, inline
 * `.form-confirmation`) wired to the real /api/leads endpoint. Used inside the
 * `.quote-page-new` contact split so the contact page is pixel-faithful to v2
 * while still delivering leads.
 */
const L = {
  en: {
    name: "Name",
    email: "Email",
    phone: "Phone",
    location: "Project location",
    projectType: "Project type",
    timing: "Target timing",
    brief: "Tell us about the room",
    submit: "Send consultation request",
    sending: "Sending…",
    sent: "Thank you — your brief is saved. Our design team will follow up shortly.",
    types: ["Kitchen", "Whole home", "Built-in", "Vanity", "Commercial"],
    timings: ["0–3 months", "3–6 months", "6–12 months", "12+ months"],
    errName: "Please enter your name.",
    errEmail: "Please enter a valid email.",
    errPhone: "Please enter a valid phone number.",
    errGeneric: "Something went wrong. Please call us.",
  },
  fr: {
    name: "Nom",
    email: "Courriel",
    phone: "Téléphone",
    location: "Lieu du projet",
    projectType: "Type de projet",
    timing: "Échéancier souhaité",
    brief: "Parlez-nous de la pièce",
    submit: "Envoyer la demande",
    sending: "Envoi…",
    sent: "Merci — votre dossier est enregistré. Notre équipe de conception vous contactera sous peu.",
    types: ["Cuisine", "Maison complète", "Intégré", "Vanité", "Commercial"],
    timings: ["0–3 mois", "3–6 mois", "6–12 mois", "12+ mois"],
    errName: "Veuillez saisir votre nom.",
    errEmail: "Veuillez saisir un courriel valide.",
    errPhone: "Veuillez saisir un numéro de téléphone valide.",
    errGeneric: "Une erreur est survenue. Appelez-nous.",
  },
} as const;

export function ConsultForm({ locale, summary, phone }: { locale: Locale; summary?: string; phone?: string }) {
  // 4.1.2 (EdgePress): any other site language uses the English labels; the error names the site's own number.
  const base = L[locale as keyof typeof L] ?? L.en;
  const t = { ...base, errGeneric: phone ? `${base.errGeneric.replace(/\.$/, "")} ${phone}.` : base.errGeneric };
  const [status, setStatus] = useState<"idle" | "sending" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const [spec, setSpec] = useState(summary ?? "");

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const fd = new FormData(e.currentTarget);
    const payload = {
      locale,
      name: String(fd.get("name") ?? ""),
      email: String(fd.get("email") ?? ""),
      phone: String(fd.get("phone") ?? ""),
      city: String(fd.get("city") ?? ""),
      projectType: String(fd.get("projectType") ?? ""),
      timeline: String(fd.get("timeline") ?? ""),
      message: [String(fd.get("message") ?? ""), spec && `\n\nColour Studio specification:\n${spec}`]
        .filter(Boolean)
        .join(""),
      hp: String(fd.get("company_website") ?? ""),
    };
    if (!payload.name.trim()) return setError(t.errName);

    setStatus("sending");
    try {
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        track("quiz_submit", { form: "consult", projectType: payload.projectType });
        setStatus("done");
        return;
      }
      const data = (await res.json().catch(() => ({}))) as { reason?: string };
      if (data.reason === "name") setError(t.errName);
      else if (data.reason === "phone") setError(t.errPhone);
      else if (data.reason === "email" || data.reason === "disposable" || data.reason === "undeliverable") setError(t.errEmail);
      else setError(t.errGeneric);
      setStatus("idle");
    } catch {
      setError(t.errGeneric);
      setStatus("idle");
    }
  }

  return (
    <form className="consult-form" onSubmit={onSubmit}>
      {/* Honeypot */}
      <input type="text" name="company_website" tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: "absolute", left: "-9999px", height: 0, width: 0 }} />

      <div className="form-pair">
        <label>{t.name}<input name="name" required /></label>
        <label>{t.email}<input name="email" type="email" required /></label>
      </div>
      <div className="form-pair">
        <label>{t.phone}<input name="phone" type="tel" /></label>
        <label>{t.location}<input name="city" required /></label>
      </div>
      <div className="form-pair">
        <label>{t.projectType}
          <select name="projectType" defaultValue={t.types[0]}>{t.types.map((x) => <option key={x}>{x}</option>)}</select>
        </label>
        <label>{t.timing}
          <select name="timeline" defaultValue={t.timings[1]}>{t.timings.map((x) => <option key={x}>{x}</option>)}</select>
        </label>
      </div>
      <label>{t.brief}<textarea name="message" rows={5} /></label>
      {spec && (
        <label>{locale === "fr" ? "Spécification du Studio" : "Colour Studio specification"}
          <textarea rows={5} value={spec} onChange={(e) => setSpec(e.target.value)} />
        </label>
      )}

      {error && <p className="form-confirmation" style={{ color: "#b4483c" }}>{error}</p>}
      <button className="ink-cta" type="submit" disabled={status === "sending"}>
        <Icon name="send" size={16} />{status === "sending" ? t.sending : t.submit}
      </button>
      {status === "done" && <p className="form-confirmation"><Icon name="check" size={17} />{t.sent}</p>}
    </form>
  );
}
