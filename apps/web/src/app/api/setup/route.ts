import { appSecret, safeEqual } from "@/lib/security";
import { serial } from "@/lib/serial";
import { NextResponse } from "next/server";
import { completeSetup, isSetupDone, signIn } from "@/lib/admin-auth";
import { getSettings, saveSettings } from "@/lib/cms-store";
import { clientIp, rateLimitDurable } from "@/lib/rate-limit";

export async function GET() {
  return NextResponse.json({ done: await isSetupDone() });
}

/** First-run setup: set the admin password + site name, then sign in. Refuses
 *  once setup is already done (so it can't be used to reset the password). */
export async function POST(request: Request) {
  if (!(await rateLimitDurable(`setup:${clientIp(request)}`, 5, 60))) {
    return NextResponse.json({ error: "Too many attempts" }, { status: 429 });
  }
  return serial("setup", async () => {
  if (await isSetupDone()) return NextResponse.json({ error: "Setup already completed" }, { status: 409 });

  const body = await request.json().catch(() => ({}));
  appSecret();
  const token = process.env.SETUP_TOKEN;
  if (!token || token.length < 32 || !safeEqual(String(body.setupToken ?? ""), token)) return NextResponse.json({ error: "Valid SETUP_TOKEN required" }, { status: 403 });
  if (process.env.EDGEPRESS_STORAGE === "kv") return NextResponse.json({ error: "Provision ADMIN_PASSWORD through deployment secrets for KV installations" }, { status: 409 });
  const password = String(body.password ?? "");
  const siteName = String(body.siteName ?? "").trim();
  if (password.length < 12) return NextResponse.json({ error: "Password must be at least 12 characters" }, { status: 422 });

  const ok = await completeSetup(password);
  if (!ok) return NextResponse.json({ error: "Could not save setup" }, { status: 500 });

  if (siteName) {
    const settings = await getSettings();
    await saveSettings({ ...settings, brandName: siteName });
  }

  await signIn(password); // sets the auth cookie so they land in the panel
  return NextResponse.json({ ok: true });
  });
}
