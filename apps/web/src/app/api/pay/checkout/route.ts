import { NextResponse } from "next/server";
import { findBlock } from "@edgepress/core/block-tree";
import { withSections } from "@/lib/section-library";
import { getPages } from "@/lib/cms-store";
import { isLive } from "@/lib/cms-types";
import { checkoutMarker, getPaymentsConfig, PAYMENT_CURRENCIES, supportsPaymentStorage } from "@/lib/payments";
import { clientIp, publicRateLimit } from "@/lib/rate-limit";
import { readBoundedBody, RequestBodyTooLarge } from "@/lib/request-body";
import { isSandbox } from "@/lib/sandbox";
import { trustedSiteOrigin } from "@/lib/site-origin";
import { defaultLocale, isLocale } from "@/i18n/config";

export const dynamic = "force-dynamic";

/**
 * Creates a Stripe HOSTED Checkout session for a payment block. Price and
 * product are read from the stored page server-side — the client only sends
 * ids, so amounts can't be tampered with. The buyer pays on stripe.com.
 */
export async function POST(request: Request) {
  if (isSandbox()) return NextResponse.json({ error: "Payments are disabled in the sandbox" }, { status: 503 });
  if (!await publicRateLimit(`pay:${clientIp(request)}`, 10, 60_000)) {
    return NextResponse.json({ error: "Too many attempts — try again shortly" }, { status: 429 });
  }
  const cfg = await getPaymentsConfig();
  if (!cfg.stripeSecretKey || !cfg.stripeWebhookSecret || !await supportsPaymentStorage()) {
    return NextResponse.json({ error: "Payments are not configured on this site" }, { status: 503 });
  }

  let body: { pageId?: unknown; blockId?: unknown; locale?: unknown };
  try {
    body = JSON.parse(new TextDecoder().decode(await readBoundedBody(request, 4096)));
  } catch (error) {
    return NextResponse.json({ error: "Invalid checkout request" }, { status: error instanceof RequestBodyTooLarge ? 413 : 400 });
  }
  if (typeof body?.pageId !== "string" || typeof body?.blockId !== "string") {
    return NextResponse.json({ error: "Invalid checkout request" }, { status: 400 });
  }
  const { pageId, blockId } = body;
  const locale = typeof body.locale === "string" && isLocale(body.locale) ? body.locale : defaultLocale;

  const page = (await getPages()).find((p) => p.id === pageId && isLive(p));
  // A payment block may sit in a synced section (4.0): look in the section's published blocks too.
  const found = page ? findBlock(await withSections(page.blocks ?? [], { mode: "inline" }), String(blockId)) : null;
  const block = found?.block.type === "payment" ? found.block : undefined;
  if (!page || !block) return NextResponse.json({ error: "Unknown payment block" }, { status: 404 });

  const data = block.data as { product?: string; amount?: string; currency?: string };
  const amount = Math.round(Number(String(data.amount ?? "").replace(",", ".")) * 100);
  const currency = PAYMENT_CURRENCIES.find(supported => supported === data.currency) ?? "usd";
  const product = String(data.product ?? "Product").trim().slice(0, 120) || "Product";
  if (!Number.isSafeInteger(amount) || amount < 50 || amount > 99_999_999) return NextResponse.json({ error: "This payment block has an invalid price" }, { status: 422 });

  const origin = trustedSiteOrigin(request.url);
  if (!origin) return NextResponse.json({ error: "Payments are not configured on this site" }, { status: 503 });
  const back = new URL(`/${locale}/${page.slug.split("/").map(encodeURIComponent).join("/")}`, origin);
  const success = new URL(back);
  success.searchParams.set("paid", "1");
  const params = new URLSearchParams({
    mode: "payment",
    "line_items[0][price_data][currency]": currency,
    "line_items[0][price_data][product_data][name]": product,
    "line_items[0][price_data][unit_amount]": String(amount),
    "line_items[0][quantity]": "1",
    success_url: success.toString(),
    cancel_url: back.toString(),
    "metadata[product]": product,
    "metadata[edgepress_checkout]": checkoutMarker({ product, amount, currency }),
  });

  const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.stripeSecretKey}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  const session = await res?.json().catch(() => null);
  const checkout = typeof session?.url === "string" ? URL.parse(session.url) : null;
  if (!res?.ok || !checkout || checkout.protocol !== "https:" || checkout.username || checkout.password) {
    console.error("[pay] Stripe session failed", res?.status);
    return NextResponse.json({ error: "Couldn't start the checkout — try again" }, { status: 502 });
  }
  return NextResponse.json({ url: checkout.toString() });
}
