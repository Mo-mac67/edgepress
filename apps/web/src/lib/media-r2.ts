import "server-only";

/**
 * Media blob storage. On Cloudflare Workers, files live in an R2 bucket
 * (binding MEDIA). Locally they fall back to files under DATA_DIR/media.
 */
type ByteRange = { start: number; end: number };
type MediaStream = { size: number; body: ReadableStream | null };

type R2Bucket = {
  put(key: string, value: ArrayBuffer | Uint8Array, opts?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  head(key: string): Promise<{ size: number } | null>;
  get(key: string, options?: { range: { offset: number; length: number } }): Promise<{
    size: number;
    body: ReadableStream;
    arrayBuffer(): Promise<ArrayBuffer>;
    httpMetadata?: { contentType?: string };
  } | null>;
  delete(key: string): Promise<void>;
  list?(options: { prefix: string; cursor?: string }): Promise<{ objects: { key: string }[]; truncated: boolean; cursor?: string }>;
};

async function bucket(): Promise<R2Bucket | null> {
  if (process.env.EDGEPRESS_MEDIA === "fs") return null;
  try {
    const mod = await import("@opennextjs/cloudflare");
    const env = mod.getCloudflareContext().env as Record<string, unknown> | undefined;
    const bound = env?.MEDIA as R2Bucket | undefined;
    if (bound) return bound;
  } catch {
    // Local self-hosts have no Cloudflare request context.
  }
  if (process.env.EDGEPRESS_MEDIA === "r2") throw new Error("R2 media storage is not configured");
  return null;
}

async function localPath(key: string): Promise<string> {
  const path = (await import("node:path")).default;
  const dir = process.env.DATA_DIR || path.join(process.cwd(), "data");
  // SECURITY: the key comes from the URL — never let it traverse out of the
  // media dir (e.g. "../admin-config.json" would expose the password hash in
  // fs/sqlite mode). Nested keys (form-uploads/<form>/<id>.<ext>) are allowed,
  // but EVERY segment must be a plain filename — no "..", ".", empty, or odd
  // characters — and the resolved path must stay under the media dir.
  const segments = key.split("/");
  if (segments.length > 4 || segments.some((s) => !/^[A-Za-z0-9._-]+$/.test(s) || s === ".." || s === ".")) {
    throw new Error("Invalid media key");
  }
  const mediaDir = path.join(dir, "media");
  const p = path.join(mediaDir, ...segments);
  if (!path.resolve(p).startsWith(path.resolve(mediaDir))) throw new Error("Invalid media key");
  return p;
}

/** S3-compatible object storage (EDGEPRESS_MEDIA=s3). Loaded lazily so it's
 *  only used when configured. */
function s3Enabled(): boolean {
  return process.env.EDGEPRESS_MEDIA === "s3";
}

export async function putMedia(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
  if (s3Enabled()) {
    const { putMediaS3 } = await import("./media-s3");
    return putMediaS3(key, bytes, contentType);
  }
  const b = await bucket();
  if (b) {
    await b.put(key, bytes, { httpMetadata: { contentType } });
    return;
  }
  const { mkdir, writeFile } = await import("node:fs/promises");
  const path = (await import("node:path")).default;
  const p = await localPath(key);
  await mkdir(path.dirname(p), { recursive: true });
  await writeFile(p, bytes);
  await writeFile(`${p}.type`, contentType, "utf8");
}

export async function getMediaBlob(key: string): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  if (s3Enabled()) {
    const { getMediaS3 } = await import("./media-s3");
    return getMediaS3(key);
  }
  const b = await bucket();
  if (b) {
    const obj = await b.get(key);
    if (!obj) return null;
    return { bytes: new Uint8Array(await obj.arrayBuffer()), contentType: obj.httpMetadata?.contentType ?? "application/octet-stream" };
  }
  try {
    const { readFile } = await import("node:fs/promises");
    const p = await localPath(key);
    const bytes = new Uint8Array(await readFile(p));
    const contentType = await readFile(`${p}.type`, "utf8").catch(() => "application/octet-stream");
    return { bytes, contentType };
  } catch {
    return null;
  }
}

/** Serve byte ranges from their backing store without loading the object in memory. */
export async function streamMedia(key: string, range?: ByteRange): Promise<MediaStream | null> {
  if (s3Enabled()) {
    const { streamMediaS3 } = await import("./media-s3");
    return streamMediaS3(key, range);
  }
  const b = await bucket();
  if (b) {
    const metadata = range ? await b.head(key) : undefined;
    if (range && !metadata) return null;
    if (range && metadata && range.start >= metadata.size) return { size: metadata.size, body: null };
    const obj = await b.get(key, range ? { range: { offset: range.start, length: range.end - range.start + 1 } } : undefined);
    return obj ? { size: obj.size, body: obj.body } : null;
  }
  const p = await localPath(key);
  const { open } = await import("node:fs/promises");
  const handle = await open(p, "r").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!handle) return null;
  try {
    const metadata = await handle.stat();
    if (!metadata.isFile()) {
      await handle.close();
      return null;
    }
    const size = metadata.size;
    let position = range?.start ?? 0;
    const end = Math.min(range?.end ?? size - 1, size - 1);
    if (position > end) {
      await handle.close();
      return { size, body: null };
    }
    return {
      size,
      body: new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            const chunk = new Uint8Array(Math.min(64 * 1024, end - position + 1));
            const { bytesRead } = await handle.read(chunk, 0, chunk.length, position);
            if (!bytesRead) throw new Error("Media ended before the expected length");
            controller.enqueue(chunk.subarray(0, bytesRead));
            position += bytesRead;
            if (position > end) {
              await handle.close();
              controller.close();
            }
          } catch (error) {
            await handle.close().catch(() => {});
            controller.error(error);
          }
        },
        cancel: () => handle.close(),
      }),
    };
  } catch (error) {
    await handle.close().catch(() => {});
    throw error;
  }
}

/** 4.1: whether a stored file still exists (R2 HEAD; on S3 assumed). */
export async function mediaExists(key: string): Promise<boolean> {
  if (s3Enabled()) return true;
  const b = await bucket();
  if (b) return !!(await (b as unknown as { head(k: string): Promise<unknown> }).head(key));
  try {
    const { stat } = await import("node:fs/promises");
    await stat(await localPath(key));
    return true;
  } catch { return false; }
}

export async function deleteMediaBlob(key: string): Promise<void> {
  if (s3Enabled()) {
    const { deleteMediaS3 } = await import("./media-s3");
    return deleteMediaS3(key);
  }
  const b = await bucket();
  if (b) {
    await b.delete(key);
    return;
  }
  try {
    const { unlink } = await import("node:fs/promises");
    const p = await localPath(key);
    // Only "already gone" counts as success; any other error propagates so the caller can retry it.
    const ignoreMissing = (e: unknown) => { if ((e as { code?: string })?.code !== "ENOENT") throw e; };
    await unlink(p).catch(ignoreMissing);
    await unlink(`${p}.type`).catch(ignoreMissing);
  } catch (e) {
    if ((e as { code?: string })?.code !== "ENOENT") throw e;
  }
}

/** Keys under a prefix (R2 or local fs). Used for backup retention; S3 returns [] (retention is skipped). */
export async function listMediaKeys(prefix: string): Promise<string[]> {
  if (s3Enabled()) return [];
  const b = await bucket();
  if (b?.list) {
    const keys: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await b.list({ prefix, cursor });
      keys.push(...page.objects.map((o) => o.key));
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    return keys;
  }
  if (b) return [];
  try {
    const { readdir } = await import("node:fs/promises");
    const path = (await import("node:path")).default;
    const dir = path.dirname(await localPath(prefix + "x"));
    const base = prefix.slice(prefix.lastIndexOf("/") + 1);
    return (await readdir(dir)).filter((f) => f.startsWith(base) && !f.endsWith(".type")).map((f) => prefix.slice(0, prefix.lastIndexOf("/") + 1) + f);
  } catch { return []; }
}
