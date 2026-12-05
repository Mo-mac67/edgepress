"use client";

import type { useAdminUI } from "./ui";

type UI = ReturnType<typeof useAdminUI>;

/** fetch() that, when the server asks for a fresh confirmation, asks for the password (and authenticator code
 *  if two-factor sign-in is on) and retries once. The password is sent only in this request's headers. */
export async function fetchWithReauth(ui: UI, url: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, init);
  if (res.status !== 401) return res;
  const d = (await res.clone().json().catch(() => ({}))) as { reauth?: boolean; totp?: boolean };
  if (!d.reauth) return res;
  const password = await ui.prompt({ title: "Confirm it's you", message: "This action changes or overwrites important data. Enter your admin password to continue.", label: "Password", type: "password", confirmLabel: "Confirm" });
  if (!password) return res;
  let code: string | null = null;
  if (d.totp) {
    code = await ui.prompt({ title: "Authenticator code", message: "Enter the current 6-digit code from your authenticator app.", label: "Code", confirmLabel: "Confirm" });
    if (!code) return res;
  }
  const headers = new Headers(init.headers);
  headers.set("x-edgepress-password", password);
  if (code) headers.set("x-edgepress-code", code);
  return fetch(url, { ...init, headers });
}
