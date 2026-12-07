import { clientIp, publicRateLimit } from "@/lib/rate-limit";
import { readBoundedBody, RequestBodyTooLarge } from "@/lib/request-body";
import { confirmSubscription } from "@/lib/newsletter-store";
const headers={"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'none'; form-action 'self'; frame-ancestors 'none'"};
export async function GET(req:Request){
 const token=new URL(req.url).searchParams.get("token")??"";
 if(!/^[a-f0-9]{64}$/.test(token))return new Response("Invalid link",{status:400,headers});
 return new Response(`<!doctype html><meta charset="utf-8"><title>Confirm subscription</title><form method="post"><input type="hidden" name="token" value="${token}"><button>Confirm subscription</button></form>`,{headers});
}
export async function POST(request: Request) {
  if (!(await publicRateLimit("newsletter-confirm:" + clientIp(request), 10, 60_000))) {
    return new Response("Too many requests.", { status: 429, headers });
  }
  let token = "";
  try {
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.split(";")[0].trim().toLowerCase() !== "application/x-www-form-urlencoded") {
      return new Response("Unsupported form format.", { status: 415, headers });
    }
    const body = await readBoundedBody(request, 1024);
    token = new URLSearchParams(new TextDecoder().decode(body)).get("token") ?? "";
  } catch (error) {
    return new Response("Invalid confirmation request.", { status: error instanceof RequestBodyTooLarge ? 413 : 400, headers });
  }
  const ok = await confirmSubscription(token);
  return new Response(ok ? "Subscription confirmed." : "Invalid or expired confirmation.", { status: ok ? 200 : 400, headers });
}
