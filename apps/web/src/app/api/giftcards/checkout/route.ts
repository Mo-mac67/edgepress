import { NextResponse } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import { findBlock } from "@edgepress/core/block-tree";
import { withSections } from "@/lib/section-library";
import { getPages } from "@/lib/cms-store";
import { isLive } from "@/lib/cms-types";
import { checkoutMarker, getPaymentsConfig, PAYMENT_CURRENCIES, supportsPaymentStorage } from "@/lib/payments";
import { GIFT_MAX, GIFT_MIN, giftCheckoutMetadata, giftProduct, RECEIPT_COOKIE, RECEIPT_HOURS } from "@/lib/giftcards";
import { giftAmounts } from "@/lib/giftcard-block";
import { clientIp, publicRateLimit } from "@/lib/rate-limit";
import { readBoundedBody, RequestBodyTooLarge } from "@/lib/request-body";
import { isSandbox } from "@/lib/sandbox";
import { trustedSiteOrigin } from "@/lib/site-origin";
import { defaultLocale, isLocale } from "@/i18n/config";

export const dynamic = "force-dynamic";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * 4.0: Stripe-hosted checkout for a gift card block. The amount must be one the block offers (or within its own
 * range when it allows any amount); the currency comes from the stored block. The card is made when Stripe reports
 * the payment (webhook), never here.
 */
export async function POST(request: Request) {
  if (isSandbox()) return NextResponse.json({ error: "Payments are disabled in the sandbox" }, { status: 503 });
  if (!(await publicRateLimit(`gift:${clientIp(request)}`, 10, 60_000))) return NextResponse.json({ error: "Too many attempts — try again shortly" }, { status: 429 });
  const cfg = await getPaymentsConfig();
  if (!cfg.stripeSecretKey || !cfg.stripeWebhookSecret || !(await supportsPaymentStorage())) return NextResponse.json({ error: "unavailable" }, { status: 503 });

  let body: Record<string, unknown>;
  try { body = JSON.parse(new TextDecoder().decode(await readBoundedBody(request, 4096))); }
  catch (error) { return NextResponse.json({ error: "Invalid request" }, { status: error instanceof RequestBodyTooLarge ? 413 : 400 }); }
  if (typeof body?.pageId !== "string" || typeof body?.blockId !== "string") return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const locale = typeof body.locale === "string" && isLocale(body.locale) ? body.locale : defaultLocale;

  const page = (await getPages()).find((p) => p.id === body.pageId && isLive(p));
  const found = page ? findBlock(await withSections(page.blocks ?? [], { mode: "inline" }), String(body.blockId)) : null;
  const block = found?.block.type === "giftCard" ? found.block : undefined;
  if (!page || !block) return NextResponse.json({ error: "Unknown gift card block" }, { status: 404 });

  const d = block.data as { amounts?: string; currency?: string; custom?: boolean; min?: string; max?: string };
  const currency = PAYMENT_CURRENCIES.find((c) => c === d.currency) ?? "usd";
  const { fixed, min, max } = giftAmounts(d);
  const amount = Math.round(Number(body.amount));
  const allowed = fixed.includes(amount) || (d.custom === true && amount >= min && amount <= max);
  if (!Number.isSafeInteger(amount) || amount < GIFT_MIN || amount > GIFT_MAX || !allowed) return NextResponse.json({ error: "amount" }, { status: 422 });

  const buyerEmail = String(body.buyerEmail ?? "").trim().toLowerCase();
  const toEmail = String(body.toEmail ?? "").trim().toLowerCase();
  if (!EMAIL_RE.test(buyerEmail) || buyerEmail.length > 120 || (toEmail && (!EMAIL_RE.test(toEmail) || toEmail.length > 120))) return NextResponse.json({ error: "email" }, { status: 422 });
  const text = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);

  const origin = trustedSiteOrigin(request.url);
  if (!origin) return NextResponse.json({ error: "unavailable" }, { status: 503 });
  const back = new URL(`/${locale}/${page.slug.split("/").map(encodeURIComponent).join("/")}`, origin);
  back.hash = `gift-${block.id}`;
  const product = giftProduct(amount, currency);
  // 4.1: the buyer's browser gets a receipt cookie; only that browser is shown the code after paying (see
  // giftReceipt). Stripe keeps only its hash, as metadata of the session.
  const prior = new RegExp(`(?:^|;\\s*)${RECEIPT_COOKIE}=([\\w-]{43})(?:;|$)`).exec(request.headers.get("cookie") ?? "")?.[1];
  const receipt = prior ?? randomBytes(32).toString("base64url");
  const receiptHash = createHash("sha256").update(receipt).digest("hex");
  // Stripe fills in {CHECKOUT_SESSION_ID} itself: the braces must stay as they are.
  const success = `${back.origin}${back.pathname}?gift={CHECKOUT_SESSION_ID}#gift-${block.id}`;
  const params = new URLSearchParams({
    mode: "payment",
    "line_items[0][price_data][currency]": currency,
    "line_items[0][price_data][product_data][name]": product,
    "line_items[0][price_data][unit_amount]": String(amount),
    "line_items[0][quantity]": "1",
    success_url: success,
    cancel_url: back.toString(),
    customer_email: buyerEmail,
    "metadata[product]": product,
    "metadata[edgepress_checkout]": checkoutMarker({ product, amount, currency }),
    ...giftCheckoutMetadata({ toName: text(body.toName, 80), toEmail, fromName: text(body.fromName, 80), message: String(body.message ?? "").trim().slice(0, 300), locale, receiptHash }),
  });
  const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.stripeSecretKey}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(), redirect: "manual", signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  const session = await res?.json().catch(() => null);
  const checkout = typeof session?.url === "string" ? URL.parse(session.url) : null;
  if (!res?.ok || !checkout || checkout.protocol !== "https:" || checkout.username || checkout.password) {
    console.error("[gift] Stripe session failed", res?.status);
    return NextResponse.json({ error: "checkout" }, { status: 502 });
  }
  const out = NextResponse.json({ url: checkout.toString() });
  out.cookies.set(RECEIPT_COOKIE, receipt, { httpOnly: true, secure: origin.startsWith("https:"), sameSite: "lax", path: "/api/giftcards", maxAge: (RECEIPT_HOURS + 24) * 3600 });
  return out;
}
