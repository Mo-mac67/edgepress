import { after, NextResponse } from "next/server";
import { clientIp, publicRateLimit } from "@/lib/rate-limit";
import { createResetToken, passwordResetUrl } from "@/lib/user-auth";
import { sendUserEmail } from "@/lib/user-email";

/**
 * Public "forgot password" endpoint. Always answers {ok:true} (no account
 * enumeration). When the account exists, a reset link is created and emailed
 * (if email is configured); otherwise the admin can generate one from the
 * dashboard's Marketplace panel.
 */
export async function POST(request: Request) {
  if (!await publicRateLimit(`forgot:${clientIp(request)}`, 5, 60_000)) {
    return NextResponse.json({ error: "Too many attempts" }, { status: 429 });
  }
  const body = await request.json().catch(() => ({}));
  const email = String(body.email ?? "").trim();
  const lang = body.lang === "fr" ? "fr" : "en";
  if (!email) return NextResponse.json({ ok: true });

  after(async () => {
    try {
      const url = passwordResetUrl(request.url, lang);
      if (!url) return;
      const created = await createResetToken(email);
      if (!created) return;
      url.searchParams.set("token", created.token);
      const subject = lang === "fr" ? "Réinitialisation de votre mot de passe" : "Reset your password";
      const text =
        lang === "fr"
          ? `Bonjour ${created.user.name},\n\nPour choisir un nouveau mot de passe, ouvrez ce lien (valide 24 h) :\n${url}\n\nSi vous n'avez pas demandé cette réinitialisation, ignorez ce courriel.`
          : `Hi ${created.user.name},\n\nTo choose a new password, open this link (valid for 24 hours):\n${url}\n\nIf you didn't request this reset, you can ignore this email.`;
      await sendUserEmail(created.user.email, subject, text);
    } catch {
      // Never expose account existence or diagnostic data in the response.
      console.error("Password reset email could not be queued");
    }
  });
  return NextResponse.json({ ok: true });
}
