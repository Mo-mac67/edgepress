import { NextResponse } from "next/server";
import { isShortEnvPassword, isTotpEnabled, memberNeeds2fa, setAuthCookie, verifyCredentials, verifyMemberTotp, verifyOwnerTotp } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit-store";
import { allowLogin } from "@/lib/login-throttle";

export async function POST(request: Request) {
  const gate = await allowLogin(request);
  if (!gate.allowed) return NextResponse.json({ error: "Too many attempts" }, { status: 429 });
  const json = (body: unknown, init?: ResponseInit) => {
    const response = NextResponse.json(body, init);
    if (gate.setCookie) response.headers.append("set-cookie", gate.setCookie);
    return response;
  };
  const { username, password, code } = await request.json().catch(() => ({}));
  // Username is optional (backward-compatible): blank = password-only login.
  const role = await verifyCredentials(username ? String(username) : undefined, String(password ?? ""));
  if (!role) {
    await logAudit({ action: "login_failed", role: null });
    if (isShortEnvPassword(String(password ?? ""))) return json({ error: "This password is set in Cloudflare (SUPERADMIN_PASSWORD or ADMIN_PASSWORD) but is shorter than 12 characters, so it is turned off. Set one of 12 or more characters, then sign in.", reason: "short-env-password" }, { status: 401 });
    return json({ error: "Invalid username or password" }, { status: 401 });
  }

  const uname = username ? String(username) : undefined;
  const pw = String(password ?? "");
  // Second factor. The owner uses config 2FA; a team member can enable their own.
  if (role === "super" && (await isTotpEnabled())) {
    if (!code) return json({ needsCode: true }); // password OK, ask for the code
    if (!(await verifyOwnerTotp(String(code)))) {
      await logAudit({ action: "login_2fa_failed", role });
      return json({ error: "Invalid authentication code", needsCode: true }, { status: 401 });
    }
  } else if (role === "admin" && (await memberNeeds2fa(uname, pw))) {
    if (!code) return json({ needsCode: true });
    if (!(await verifyMemberTotp(uname, pw, String(code)))) {
      await logAudit({ action: "login_2fa_failed", role });
      return json({ error: "Invalid authentication code", needsCode: true }, { status: 401 });
    }
  }

  await setAuthCookie(role, pw, uname);
  await logAudit({ action: "login", role });
  return json({ ok: true, role });
}
