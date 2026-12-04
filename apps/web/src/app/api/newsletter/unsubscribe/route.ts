import { clientIp, publicRateLimit } from "@/lib/rate-limit";
import { readBoundedBody, RequestBodyTooLarge } from "@/lib/request-body";
import { isValidUnsubscribe, unsubscribe, unsubscribeById } from "@/lib/newsletter-store";

export const dynamic = "force-dynamic";

const headers = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'none'; form-action 'self'; frame-ancestors 'none'",
};

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token") ?? "";
  if (!/^[a-f0-9]{64}$/.test(token)) return new Response("Invalid link.", { status: 400, headers });
  return new Response(
    '<!doctype html><meta charset="utf-8"><title>Unsubscribe</title><form method="post"><button name="List-Unsubscribe" value="One-Click">Unsubscribe</button></form>',
    { headers },
  );
}

export async function POST(request: Request) {
  if (!(await publicRateLimit("newsletter-unsubscribe:" + clientIp(request), 10, 60_000))) {
    return new Response("Too many requests.", { status: 429, headers });
  }
  let form: FormData;
  try {
    const formType = request.headers.get("content-type") ?? "";
    const bytes = await readBoundedBody(request, 2048);
    form = await new Response(bytes, { headers: { "Content-Type": formType } }).formData();
  } catch (error) {
    return new Response("Invalid request.", { status: error instanceof RequestBodyTooLarge ? 413 : 400, headers });
  }
  const url = new URL(request.url);
  const token = url.searchParams.get("token") ?? "";
  if (form.get("List-Unsubscribe") !== "One-Click" || !/^[a-f0-9]{64}$/.test(token)) {
    return new Response("Invalid request.", { status: 400, headers });
  }
  const id = url.searchParams.get("id");
  const email = url.searchParams.get("email") ?? "";
  const ok = id
    ? await unsubscribeById(id, token)
    : !!email && isValidUnsubscribe(email, token) && await unsubscribe(email);
  return new Response(ok ? "Subscription removed." : "Invalid or already used link.", { status: ok ? 200 : 400, headers });
}
