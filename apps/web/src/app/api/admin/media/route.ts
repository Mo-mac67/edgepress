import { mediaExtension, mediaType } from "@/lib/media-security";
import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { hasAdminTab } from "@/lib/admin-auth";
import { addMedia, cleanFolder, getMedia } from "@/lib/cms-store";
import { deleteMediaBlob, putMedia } from "@/lib/media-r2";
import { readBoundedBody, RequestBodyTooLarge } from "@/lib/request-body";

export async function GET() {
  if (!(await hasAdminTab("media"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ media: await getMedia() });
}

export async function POST(request: Request) {
  if (!(await hasAdminTab("media"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let file;
  let folder = "";
  try {
    const body = await readBoundedBody(request, 25 * 1024 * 1024 + 64 * 1024);
    const form = await new Response(body, { headers: { "Content-Type": request.headers.get("content-type") ?? "" } }).formData();
    file = form.get("file");
    folder = cleanFolder(form.get("folder"));
  } catch (error) {
    if (error instanceof RequestBodyTooLarge) return NextResponse.json({ error: "Max 25 MB" }, { status: 413 });
    return NextResponse.json({ error: "Invalid form data" }, { status: 400 });
  }
  if (!(file instanceof File)) return NextResponse.json({ error: "No file" }, { status: 400 });

  if (file.size > 25 * 1024 * 1024) return NextResponse.json({ error: "Max 25 MB" }, { status: 413 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const detected = mediaType(bytes);
  if (!detected || detected === "application/pdf") return NextResponse.json({ error: "Unsupported media" }, { status: 415 });
  const isVideo = detected.startsWith("video/");
  const isAudio = !isVideo && detected.startsWith("audio/");
  const kind = isVideo ? "video" : isAudio ? "audio" : "image";
  // Workers accept request bodies up to ~100MB on the free plan.
  const maxBytes = (isVideo ? 25 : isAudio ? 25 : 8) * 1024 * 1024;
  if (file.size > maxBytes) {
    return NextResponse.json({ error: `File too large (max ${isVideo ? "25MB for video" : isAudio ? "25MB for audio" : "8MB for images"})` }, { status: 413 });
  }

  const ext = mediaExtension(detected);
  const id = randomUUID().slice(0, 12);
  const key = `${id}.${ext}`;
  const item = {
    id,
    key,
    url: `/api/media/${key}`,
    filename: file.name,
    size: file.size,
    kind: kind as "video" | "image" | "audio",
    uploadedAt: new Date().toISOString(),
    ...(folder ? { folder } : {}),
  };
  try {
    await putMedia(key, bytes, detected);
    await addMedia(item);
  } catch {
    await deleteMediaBlob(key).catch(() => {});
    return NextResponse.json({ error: "Could not save the media" }, { status: 503 });
  }
  return NextResponse.json({ item }, { status: 201 });
}
