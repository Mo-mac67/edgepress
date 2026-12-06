import { randomUUID } from "node:crypto";
import { mediaExtension, mediaType } from "@/lib/media-security";
import { NextResponse } from "next/server";
import { sendNotification } from "@/lib/email";
import { addSubmission, getForm, validateSubmission } from "@/lib/forms-store";
import { deleteMediaBlob, putMedia } from "@/lib/media-r2";
import { clientIp, publicRateLimit } from "@/lib/rate-limit";
import { isSpam } from "@/lib/spam";
import { dispatchWebhook } from "@/lib/webhooks";
import { readBoundedBody, RequestBodyTooLarge } from "@/lib/request-body";

export const dynamic = "force-dynamic";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type" };
const FILE_LIMIT = 5 * 1024 * 1024;
const UPLOAD_LIMIT = 12 * 1024 * 1024;
const JSON_LIMIT = 64 * 1024;
const MAX_FILES = 3;

/** 3.8: a plain HTML form (an imported page posts with ?back=1) gets a short page instead of JSON. */
function page(message: string, ok: boolean, status: number) {
  const esc = message.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  return new NextResponse(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${ok ? "Sent" : "Not sent"}</title><style>body{font:16px/1.6 system-ui,"Vazirmatn",sans-serif;display:grid;place-items:center;min-height:90vh;margin:0;color:#1d2230;background:#f7f7f9}div{max-width:30rem;padding:2rem;text-align:center;border-radius:1rem;background:#fff;box-shadow:0 10px 30px rgba(0,0,0,.08)}b{display:block;font-size:1.3rem;margin-bottom:.4rem;color:${ok ? "#14753a" : "#b42318"}}</style></head><body><div><b>${ok ? "✓" : "!"}</b>${esc}</div></body></html>`, { status, headers: { ...cors, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'", "Cache-Control": "no-store" } });
}
function reply(htmlReply: boolean) {
  return (error: string, status: number) => (htmlReply ? page(error, false, status) : NextResponse.json({ error }, { status, headers: cors }));
}

export function OPTIONS() {
  return new NextResponse(null, { headers: cors });
}

/** Public form submission. Rate-limited, honeypot-protected, schema-validated. */
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const htmlReply = new URL(request.url).searchParams.get("back") === "1";
  const fail = reply(htmlReply);
  if (!await publicRateLimit(`form:${slug}:${clientIp(request)}`, 8, 60_000)) {
    return fail("Too many requests", 429);
  }
  const form = await getForm(slug);
  if (!form) return fail("Unknown form", 404);

  const contentType = request.headers.get("content-type") ?? "";
  const multipart = contentType.toLowerCase().startsWith("multipart/form-data;");
  const urlencoded = contentType.toLowerCase().startsWith("application/x-www-form-urlencoded");
  const body: Record<string, unknown> = Object.create(null);
  const fileFields = new Set(form.fields.filter(field => field.type === "file").map(field => field.key));
  const pendingFiles: { field: string; file: File }[] = [];
  try {
    const bytes = await readBoundedBody(request, multipart ? UPLOAD_LIMIT : JSON_LIMIT);
    if (multipart) {
      const fd = await new Response(bytes, { headers: { "Content-Type": contentType } }).formData();
      const seen = new Set<string>();
      for (const [field, value] of fd.entries()) {
        if (typeof value === "string") {
          if (!fileFields.has(field)) body[field] = value;
          continue;
        }
        if (value.size === 0) continue;
        if (!fileFields.has(field) || seen.has(field)) return fail("Unexpected file field", 422);
        if (value.size > FILE_LIMIT) return fail("File too large (max 5 MB)", 413);
        seen.add(field);
        if (seen.size > MAX_FILES) return fail("A maximum of 3 files is allowed", 413);
        pendingFiles.push({ field, file: value });
      }
    } else if (urlencoded) {
      for (const [field, value] of new URLSearchParams(new TextDecoder().decode(bytes))) if (!fileFields.has(field)) body[field] = value;
    } else {
      const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return fail("Invalid form data", 400);
      for (const [field, value] of Object.entries(parsed)) {
        if (!fileFields.has(field) && (value === null || ["boolean", "number", "string"].includes(typeof value))) {
          body[field] = value;
        }
      }
    }
  } catch (error) {
    return error instanceof RequestBodyTooLarge ? fail("Form data too large", 413) : fail("Invalid form data", 400);
  }
  // Honeypot: hidden "_hp" field filled → pretend success, store nothing.
  if (body._hp) return htmlReply ? page(form.successMessage, true, 200) : NextResponse.json({ ok: true }, { headers: cors });

  // Validate with generated file references, then persist only visible fields.
  const uploads: { field: string; key: string; bytes: Uint8Array; type: string }[] = [];
  for (const { field, file } of pendingFiles) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = mediaType(bytes);
    if (!type || type === "image/svg+xml" || (!type.startsWith("image/") && type !== "application/pdf")) return fail("Unsupported file content", 415);
    const key = `form-uploads/${slug}/${randomUUID()}.${mediaExtension(type)}`;
    uploads.push({ field, key, bytes, type });
    body[field] = `/api/media/${key}`;
  }

  const result = validateSubmission(form, body);
  if (!result.ok) return fail(result.error, 422);

  const spam = isSpam(Object.values(result.data).map(String).join(" "));
  const stored: string[] = [];
  let sub;
  try {
    for (const { field, key, bytes, type } of uploads) {
      if (!Object.hasOwn(result.data, field)) continue;
      stored.push(key);
      await putMedia(key, bytes, type);
    }
    sub = await addSubmission(slug, result.data, spam, stored);
  } catch {
    await Promise.allSettled(stored.map(key => deleteMediaBlob(key)));
    return fail("Could not save the submission", 503);
  }
  // Per-form notification email (falls back to LEAD_NOTIFY_TO). Spam skipped.
  const notifyTo = form.notifyEmail || process.env.LEAD_NOTIFY_TO;
  const effects = [];
  if (!spam) effects.push(dispatchWebhook("form.submitted", { form: slug, submission: sub }));
  if (notifyTo && !spam) {
    const lines = form.fields.map((f) => `${f.label}: ${String(result.data[f.key] ?? "—")}`);
    effects.push(sendNotification(notifyTo, `New "${form.name}" submission`, lines.join("\n")));
  }
  if ((await Promise.allSettled(effects)).some(effect => effect.status === "rejected")) {
    console.error("[forms] notification failed after submission was saved");
  }
  if (htmlReply) return page(form.successMessage, true, 201);
  return NextResponse.json({ ok: true, message: form.successMessage }, { status: 201, headers: cors });
}
