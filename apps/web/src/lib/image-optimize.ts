/**
 * 4.0: photos are made web-sized in the browser before upload: at most 2560 px on the longer side, saved as WebP
 * (JPEG where the browser cannot write WebP). Camera metadata such as the location goes with it. Pictures that are
 * already small, animated (GIF), vector (SVG) or in a format the browser cannot redraw are uploaded as they are,
 * and so is a picture within the size limit whose new version would not be smaller. The site then serves each picture in the sizes a page needs.
 */
export const OPTIMIZE_MAX_SIDE = 2560;
const MIN_BYTES = 400 * 1024; // smaller files are left alone unless they are too large in pixels
const REDRAWABLE = /^image\/(jpeg|png|webp|bmp)$/;

export type Optimized = { file: File; before: number; after: number; changed: boolean };

async function encode(canvas: OffscreenCanvas | HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  if ("convertToBlob" in canvas) return canvas.convertToBlob({ type, quality }).catch(() => null);
  return new Promise((r) => (canvas as HTMLCanvasElement).toBlob((b) => r(b), type, quality));
}

export async function optimizeImage(file: File, maxSide = OPTIMIZE_MAX_SIDE): Promise<Optimized> {
  const same: Optimized = { file, before: file.size, after: file.size, changed: false };
  if (!REDRAWABLE.test(file.type) || typeof createImageBitmap !== "function") return same;
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }); } catch { return same; }
  const { width, height } = bitmap;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  if (scale === 1 && file.size < MIN_BYTES) { bitmap.close(); return same; }
  const w = Math.round(width * scale), h = Math.round(height * scale);
  const canvas: OffscreenCanvas | HTMLCanvasElement = typeof OffscreenCanvas === "function" ? new OffscreenCanvas(w, h) : Object.assign(document.createElement("canvas"), { width: w, height: h });
  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) { bitmap.close(); return same; }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  let blob = await encode(canvas, "image/webp", 0.82);
  let ext = "webp";
  if (!blob || blob.type !== "image/webp") {
    // No WebP writer (older Safari): JPEG for photos; a PNG (it may be transparent) stays as it is.
    if (file.type === "image/png") return same;
    blob = await encode(canvas, "image/jpeg", 0.85);
    ext = "jpg";
  }
  // A picture larger than the limit is always replaced by the resized one; otherwise only when it is smaller.
  if (!blob || (scale === 1 && blob.size >= file.size)) return same;
  const name = file.name.replace(/\.[^.]+$/, "") + `.${ext}`;
  return { file: new File([blob], name, { type: blob.type, lastModified: file.lastModified }), before: file.size, after: blob.size, changed: true };
}

export const sizeLabel = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
