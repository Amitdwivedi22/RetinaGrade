import "server-only";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { Transform, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import sharp from "sharp";
import type { PrivateImageStorage, TemporaryFile } from "./interface";
import { IMAGE_LIMITS } from "../../lib/upload/config";
import { byteLimiter, validatePngChunks } from "./normalize";
import { logEvent } from "../http/logging";

async function consume(storage: PrivateImageStorage, key: string, signal: AbortSignal, stage?: TemporaryFile) {
  const object = await storage.open(key);
  const hash = createHash("sha256"); let byteSize = 0;
  const checksum = new Transform({ transform(chunk: Buffer, _encoding, next) { byteSize += chunk.length; hash.update(chunk); next(null, chunk); } });
  await pipeline(object.stream, byteLimiter(IMAGE_LIMITS.maxStoredBytes), checksum,
    stage ? createWriteStream(stage.path, { flags: "w", mode: 0o600 }) : new Writable({ write(_chunk, _encoding, next) { next(); } }), { signal });
  if (byteSize !== object.byteSize) throw new Error("Stored image changed during inspection.");
  return { checksumSha256: hash.digest("hex"), byteSize };
}
export function hashStoredObject(storage: PrivateImageStorage, key: string) {
  return consume(storage, key, AbortSignal.timeout(IMAGE_LIMITS.timeoutMs));
}
// Backfill establishes a baseline of the current object, not historical authenticity.
// Validate a bounded private snapshot without transforming or rewriting the stored object.
export async function validateAndHashStoredImage(storage: PrivateImageStorage, image: { storageKey: string; mimeType: string; byteSize: number; width: number; height: number }) {
  const signal = AbortSignal.timeout(IMAGE_LIMITS.timeoutMs);
  const file = await storage.temporary();
  try {
    const measured = await consume(storage, image.storageKey, signal, file);
    if (measured.byteSize !== image.byteSize) throw new Error("Stored size mismatch.");
    const options = { failOn: "warning" as const, limitInputPixels: IMAGE_LIMITS.maxPixels, unlimited: false };
    const metadata = await sharp(file.path, options).metadata();
    const expected = image.mimeType === "image/png" ? "png" : image.mimeType === "image/jpeg" ? "jpeg" : null;
    if (!expected || metadata.format !== expected || metadata.width !== image.width || metadata.height !== image.height ||
      !metadata.width || !metadata.height || metadata.width > IMAGE_LIMITS.maxDimension || metadata.height > IMAGE_LIMITS.maxDimension ||
      metadata.width * metadata.height > IMAGE_LIMITS.maxPixels || (metadata.pages ?? 1) > 1) throw new Error("Stored content mismatch.");
    if (expected === "png") await validatePngChunks(file.path);
    await pipeline(sharp(file.path, options).timeout({ seconds: 30 }).raw(), new Writable({ write(_chunk, _encoding, next) { next(); } }), { signal });
    signal.throwIfAborted();
    return measured;
  } finally { await file.dispose().catch(() => logEvent("image_temporary_cleanup_failed")); }
}
