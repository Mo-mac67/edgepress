"use client";

/** Live password strength with a checklist of requirements: met ones are ticked, open ones stay visible. */
const COMMON = ["password", "123456", "qwerty", "letmein", "welcome", "admin", "iloveyou", "monkey", "dragon", "football", "abc123", "111111", "edgepress"];

export type PasswordCheck = { label: string; ok: boolean; required?: boolean };

export function passwordChecks(pw: string, avoid: string[] = []): PasswordCheck[] {
  const lower = pw.toLowerCase();
  const words = avoid.map((w) => w.toLowerCase().trim()).filter((w) => w.length >= 3);
  return [
    { label: "At least 12 characters", ok: pw.length >= 12, required: true },
    { label: "Upper- and lower-case letters", ok: /[a-z]/.test(pw) && /[A-Z]/.test(pw) },
    { label: "At least one number", ok: /\d/.test(pw) },
    { label: "At least one symbol (e.g. ! ? # %)", ok: /[^A-Za-z0-9]/.test(pw) },
    { label: "No common or obvious words", ok: pw.length > 0 && !COMMON.some((c) => lower.includes(c)) && !words.some((w) => lower.includes(w)) },
    { label: "No character repeated 3+ times in a row", ok: pw.length > 0 && !/(.)\1\1/.test(pw) },
  ];
}

export function passwordScore(pw: string, avoid: string[] = []): { score: number; label: string } {
  if (!pw) return { score: 0, label: "" };
  const checks = passwordChecks(pw, avoid);
  let score = checks.filter((c) => c.ok).length - 1 + (pw.length >= 16 ? 1 : 0) + (pw.length >= 20 ? 1 : 0);
  if (pw.length < 12) score = Math.min(score, 1);
  score = Math.max(0, Math.min(4, Math.round(score * 4 / 7)));
  return { score, label: ["Very weak", "Weak", "Fair", "Strong", "Excellent"][score] };
}

export default function PasswordMeter({ value, avoid = [] }: { value: string; avoid?: string[] }) {
  const checks = passwordChecks(value, avoid);
  const { score, label } = passwordScore(value, avoid);
  const tone = ["var(--ep3-danger)", "var(--ep3-danger)", "var(--ep3-warn)", "var(--ep3-ok)", "var(--ep3-ok)"][score];
  return (
    <div className="ep3-pw" aria-live="polite">
      <div className="ep3-pw-bar" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => <span key={i} style={{ background: value && i < Math.max(1, score) ? tone : undefined }} />)}
      </div>
      <p className="ep3-pw-label">{value ? <>Strength: <b style={{ color: tone }}>{label}</b></> : "Use a passphrase: several unrelated words are strong and easy to remember."}</p>
      <ul className="ep3-checklist">
        {checks.map((c) => (
          <li key={c.label} data-ok={c.ok || undefined}>
            <span aria-hidden="true">{c.ok ? "✓" : "○"}</span>
            {c.label}{c.required ? <em> required</em> : null}
            <span className="sr-only">{c.ok ? " (met)" : " (not met yet)"}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
