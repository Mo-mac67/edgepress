import "server-only";
import { emailApiKey, resendFetch } from "./outbound";
import { formatMoney, getGiftCardById, markGiftCardEmailed, type GiftCard } from "./giftcards";
import { getSettings } from "./cms-store";

/**
 * 4.0: the gift card email, in the language the card was bought in (English, French or Persian). The recipient gets
 * the code; when someone else bought it, the buyer gets a receipt with the code too (in case it does not arrive).
 */
const MAIL = {
  en: {
    subjectFrom: (from: string) => `${from} sent you a gift card`, subject: "Your gift card", hello: "Hello", sent: (from: string, site: string) => `${from} sent you a gift card for ${site}.`,
    yours: (site: string) => `Here is your gift card for ${site}.`, amount: "Amount", code: "Code", use: "To use it, show this code when you pay, or enter it when you book online.",
    receiptSubject: "Your gift card was sent", receipt: (to: string) => `Thank you! Your gift card was sent to ${to}. The code is below in case they need it.`, someone: "Someone",
  },
  fr: {
    subjectFrom: (from: string) => `${from} vous offre une carte-cadeau`, subject: "Votre carte-cadeau", hello: "Bonjour", sent: (from: string, site: string) => `${from} vous offre une carte-cadeau pour ${site}.`,
    yours: (site: string) => `Voici votre carte-cadeau pour ${site}.`, amount: "Montant", code: "Code", use: "Pour l’utiliser, présentez ce code au moment de payer, ou saisissez-le en réservant en ligne.",
    receiptSubject: "Votre carte-cadeau a été envoyée", receipt: (to: string) => `Merci ! Votre carte-cadeau a été envoyée à ${to}. Le code figure ci-dessous au besoin.`, someone: "Quelqu’un",
  },
  fa: {
    subjectFrom: (from: string) => `${from} برای شما کارت هدیه فرستاده است`, subject: "کارت هدیه‌ی شما", hello: "سلام", sent: (from: string, site: string) => `${from} برای شما یک کارت هدیه‌ی ${site} فرستاده است.`,
    yours: (site: string) => `این کارت هدیه‌ی شما برای ${site} است.`, amount: "مبلغ", code: "کد", use: "برای استفاده، هنگام پرداخت این کد را نشان دهید یا هنگام رزرو آنلاین واردش کنید.",
    receiptSubject: "کارت هدیه‌ی شما فرستاده شد", receipt: (to: string) => `سپاس! کارت هدیه‌ی شما برای ${to} فرستاده شد. کد در پایین آمده است، اگر لازم شد.`, someone: "کسی",
  },
} as const;

/** The emails of a card (pure, for tests): to the recipient, and a receipt to a different buyer. */
export function giftCardMessages(card: GiftCard, site: string): { to: string; subject: string; text: string }[] {
  const lang = card.locale === "fa" || card.locale === "fr" ? card.locale : "en";
  const L = MAIL[lang];
  const recipient = card.toEmail ?? card.buyerEmail;
  if (!recipient) return [];
  const money = formatMoney(card.amount, card.currency, lang);
  const lines = [
    `${L.hello}${card.toName ? ` ${card.toName}` : ""},`, "",
    card.fromName ? L.sent(card.fromName, site) : L.yours(site), "",
    `${L.amount}: ${money}`, `${L.code}: ${card.code}`, "",
    ...(card.message ? [`“${card.message}”`, ...(card.fromName ? [`— ${card.fromName}`] : []), ""] : []),
    L.use, "", site,
  ];
  const out = [{ to: recipient, subject: `${card.fromName && card.toEmail ? L.subjectFrom(card.fromName) : L.subject} · ${site}`, text: lines.join("\n") }];
  if (card.toEmail && card.buyerEmail && card.buyerEmail !== card.toEmail) {
    out.push({ to: card.buyerEmail, subject: `${L.receiptSubject} · ${site}`, text: [L.receipt(card.toName ? `${card.toName} (${card.toEmail})` : card.toEmail), "", `${L.amount}: ${money}`, `${L.code}: ${card.code}`, "", site].join("\n") });
  }
  return out;
}

/** Sends the card's emails. Returns false without an email provider (the owner can copy the code instead). */
export async function sendGiftCardMail(id: string, opts: { force?: boolean } = {}): Promise<boolean> {
  const card = await getGiftCardById(id);
  const apiKey = emailApiKey();
  if (!card || card.status !== "active" || (card.emailedAt && !opts.force) || !apiKey || !process.env.LEAD_NOTIFY_FROM) return false;
  let site = "EdgePress";
  try { site = ((await getSettings()).brandName as string) || site; } catch { /* default */ }
  const messages = giftCardMessages(card, site);
  if (!messages.length) return false;
  let sent = 0;
  for (const [i, m] of messages.entries()) {
    const res = await resendFetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": `ep-gift-${card.id}-${i}${opts.force ? `-${Date.now()}` : ""}` },
      body: JSON.stringify({ from: process.env.LEAD_NOTIFY_FROM, to: m.to, subject: m.subject, text: m.text }),
      signal: AbortSignal.timeout(10000),
    }).catch(() => null);
    if (res?.ok) sent++;
  }
  if (sent) await markGiftCardEmailed(card.id, messages[0].to);
  return sent > 0;
}
