import { NextResponse } from "next/server";
import { getRole } from "@/lib/admin-auth";
import { getMedia } from "@/lib/cms-store";
import { putMedia } from "@/lib/media-r2";
import { looksLikeSvg, mediaAccess, mediaExtension, mediaType } from "@/lib/media-security";
import { readBoundedBody, RequestBodyTooLarge } from "@/lib/request-body";
import { sanitizeSvg } from "@/lib/safe-html";

/**
 * 4.1 media backup: puts one file of a media ZIP (Backup › Download media files) back at its own address, so pages
 * restored from a backup find their pictures again. Owner only; only addresses the Media library lists (restore the
 * JSON backup first); the file is checked by its bytes like any upload and must match the address's type.
 */
export async function POST(request: Request) {
  if ((await getRole()) !== "super") return NextResponse.json({ error: "Owner only" }, { status: 403 });
  let key = "", file: FormDataEntryValue | null = null;
  try {
    const body = await readBoundedBody(request, 25 * 1024 * 1024 + 64 * 1024);
    const form = await new Response(body, { headers: { "Content-Type": request.headers.get("content-type") ?? "" } }).formData();
    key = String(form.get("key") ?? "");
    file = form.get("file");
  } catch (error) {
    return NextResponse.json({ error: error instanceof RequestBodyTooLarge ? "Max 25 MB" : "Invalid form data" }, { status: error instanceof RequestBodyTooLarge ? 413 : 400 });
  }
  if (!(file instanceof File)) return NextResponse.json({ error: "No file" }, { status: 400 });
  if (mediaAccess(key.split("/")) !== "public") return NextResponse.json({ error: "Not a media address" }, { status: 422 });
  if (!(await getMedia()).some((m) => m.key === key)) return NextResponse.json({ error: "The Media library has no file at this address: restore the backup first" }, { status: 404 });
  let bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength <= 2 * 1024 * 1024 && looksLikeSvg(bytes)) {
    const clean = sanitizeSvg(new TextDecoder().decode(bytes));
    if (!clean) return NextResponse.json({ error: "Unsupported media" }, { status: 415 });
    bytes = new TextEncoder().encode(clean);
  }
  const detected = mediaType(bytes);
  const ext = key.split(".").pop()?.toLowerCase() ?? "";
  const same = (a: string, b: string) => a === b || (["jpg", "jpeg"].includes(a) && ["jpg", "jpeg"].includes(b));
  if (!detected || !same(mediaExtension(detected), ext)) return NextResponse.json({ error: "The file does not match its address" }, { status: 415 });
  await putMedia(key, bytes, detected);
  return NextResponse.json({ ok: true, key });
}
