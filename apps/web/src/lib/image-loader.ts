/** next/image loader: uploaded media get a width hint the media route turns into a resized AVIF/WebP. */
export default function edgepressImageLoader({ src, width }: { src: string; width: number }): string {
  if (src.startsWith("/api/media/") && !src.includes("?")) return `${src}?w=${width}`;
  return src;
}
