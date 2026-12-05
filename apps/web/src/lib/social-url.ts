/** A social link the visitor can open: https pages, mailto: for email, tel: for phone (plain addresses and numbers are accepted). */
export function socialUrl(network: string, raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  if (network === "email") { const e = v.replace(/^mailto:/i, ""); return /^[^@\s"'<>]+@[^@\s"'<>]+\.[a-z]{2,}$/i.test(e) ? `mailto:${e}` : null; }
  if (network === "phone" || (network === "whatsapp" && /^\+?[\d\s()-]{6,}$/.test(v))) {
    const n = v.replace(/^tel:/i, "").replace(/[^\d+]/g, "");
    if (n.length < 6) return null;
    return network === "whatsapp" ? `https://wa.me/${n.replace(/^\+/, "")}` : `tel:${n}`;
  }
  if (/^https:\/\/[^\s"'<>\\]+$/i.test(v)) return v;
  if (/^http:\/\/[^\s"'<>\\]+$/i.test(v)) return v.replace(/^http:/i, "https:");
  return null;
}

