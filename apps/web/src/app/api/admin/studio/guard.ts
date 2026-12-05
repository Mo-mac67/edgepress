import { NextResponse } from "next/server";
import { getAdminUsername, getRole } from "@/lib/admin-auth";
import { readBoundedBody, RequestBodyTooLarge } from "@/lib/request-body";

/** AI Studio is the owner's: every route starts here. Returns the parsed JSON body (bounded) or a response. */
export async function ownerJson<T>(request: Request, max = 256 * 1024): Promise<{ body: T; by: string } | { error: NextResponse }> {
  if ((await getRole()) !== "super") return { error: NextResponse.json({ error: "Owner only" }, { status: 403 }) };
  try {
    const raw = await readBoundedBody(request, max);
    const body = JSON.parse(new TextDecoder().decode(raw)) as T;
    if (!body || typeof body !== "object") throw new Error("bad");
    return { body, by: String((await getAdminUsername()) ?? "super") };
  } catch (e) {
    return { error: NextResponse.json({ error: e instanceof RequestBodyTooLarge ? "Request too large" : "Invalid request" }, { status: e instanceof RequestBodyTooLarge ? 413 : 400 }) };
  }
}
export async function isOwner(): Promise<boolean> {
  return (await getRole()) === "super";
}
