import { createHmac, randomBytes } from "node:crypto";
import { clientIp, rateLimitDurable } from "./rate-limit";
import { appSecret, safeEqual } from "./security";

/**
 * Login throttling a stranger cannot use to lock the owner out.
 * Trusted IP: 10/min per IP. No trusted IP: 10/min per signed device cookie; cookie-less requests share
 * a 30/min bucket and are given a cookie once admitted.
 */
const DEVICE_COOKIE = "ep_dev";
const sign = (id: string) => createHmac("sha256", appSecret()).update("device:" + id).digest("hex").slice(0, 32);

function deviceFrom(request: Request): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [name, value = ""] = part.trim().split("=");
    if (name !== DEVICE_COOKIE) continue;
    const [id, signature] = value.split(".");
    if (id && signature && /^[a-f0-9]{24}$/.test(id) && safeEqual(signature, sign(id))) return id;
  }
  return null;
}

export async function allowLogin(request: Request): Promise<{ allowed: boolean; setCookie?: string }> {
  const ip = clientIp(request);
  if (!ip.startsWith("untrusted:")) return { allowed: await rateLimitDurable(`login:${ip}`, 10, 60) };
  const device = deviceFrom(request);
  if (device) return { allowed: await rateLimitDurable(`login:dev:${device}`, 10, 60) };
  if (!(await rateLimitDurable("login:nocookie", 30, 60))) return { allowed: false };
  const id = randomBytes(12).toString("hex");
  const secure = process.env.NODE_ENV === "production" && process.env.EDGEPRESS_INSECURE_HTTP !== "1";
  return { allowed: true, setCookie: `${DEVICE_COOKIE}=${id}.${sign(id)}; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=31536000${secure ? "; Secure" : ""}` };
}
