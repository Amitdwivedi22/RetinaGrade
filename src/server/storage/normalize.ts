import "server-only";
import { logEvent } from "../http/logging";
import sharp from "sharp";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { open as openFile } from "node:fs/promises";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { IMAGE_LIMITS, UPLOAD_CONFIG } from "../../lib/upload/config";
import { RecordError } from "../records/errors";
import type { PrivateImageStorage } from "./interface";

export function byteLimiter(limit: number) {
  let bytes = 0;
  return new Transform({ transform(chunk: Buffer, _encoding, next) {
    bytes += chunk.length;
    next(bytes > limit ? new RecordError(413, "IMAGE_TOO_LARGE", "The image exceeds the size limit.") : null, chunk);
  } });
}

export async function normalizeImage(request: Request, storage: PrivateImageStorage, signal: AbortSignal) {
  const mime = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (mime !== "image/jpeg" && mime !== "image/png") throw new RecordError(415, "IMAGE_TYPE", "Send a JPEG or PNG image body.");
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > UPLOAD_CONFIG.maxSizeBytes)) throw new RecordError(413, "IMAGE_TOO_LARGE", "Choose an image up to 10 MiB.");
  if (!request.body) throw new RecordError(400, "INVALID_IMAGE", "Choose a valid JPEG or PNG image.");
  const input = await storage.temporary();
  let output: Awaited<ReturnType<PrivateImageStorage["temporary"]>> | undefined;
  try {
    await pipeline(Readable.fromWeb(request.body as Parameters<typeof Readable.fromWeb>[0]), byteLimiter(UPLOAD_CONFIG.maxSizeBytes), createWriteStream(input.path, { flags: "w", mode: 0o600 }), { signal });
    const handle = await openFile(input.path, "r");
    const signature = Buffer.alloc(8);
    try { await handle.read(signature, 0, 8, 0); } finally { await handle.close(); }
    const png = signature.equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const jpeg = signature[0] === 255 && signature[1] === 216 && signature[2] === 255;
    if ((mime === "image/png" && !png) || (mime === "image/jpeg" && !jpeg)) throw new RecordError(422, "INVALID_IMAGE", "The file content does not match its image type.");
    if (png) await validatePngChunks(input.path);
    const options = { failOn: "warning" as const, limitInputPixels: IMAGE_LIMITS.maxPixels, unlimited: false };
    const metadata = await sharp(input.path, options).metadata().catch(() => { throw new RecordError(422, "INVALID_IMAGE", "The image is corrupt or exceeds the image limits."); });
    if (!metadata.width || !metadata.height || metadata.width > IMAGE_LIMITS.maxDimension || metadata.height > IMAGE_LIMITS.maxDimension || metadata.width * metadata.height > IMAGE_LIMITS.maxPixels || (metadata.pages ?? 1) > 1 || metadata.format !== (png ? "png" : "jpeg")) {
      throw new RecordError(422, "IMAGE_DIMENSIONS", "Use a still image up to 8,192 pixels per side and 25 million pixels.");
    }
    output = await storage.temporary();
    const encoder = sharp(input.path, options).autoOrient().toColourspace("srgb").png({ palette: false }).timeout({ seconds: 30 });
    const hash = createHash("sha256");
    let byteSize = 0;
    const checksum = new Transform({ transform(chunk: Buffer, _encoding, next) { byteSize += chunk.length; hash.update(chunk); next(null, chunk); } });
    let info: { width: number; height: number; size: number } | undefined;
    encoder.on("info", (value) => { info = value; });
    try {
      await pipeline(encoder, byteLimiter(IMAGE_LIMITS.maxStoredBytes), checksum, createWriteStream(output.path, { flags: "w", mode: 0o600 }), { signal });
    } catch (error) {
      if (error instanceof RecordError || signal.aborted || (error as NodeJS.ErrnoException).code) throw error;
      throw new RecordError(422, "INVALID_IMAGE", "The image could not be fully decoded. Choose an uncorrupted image.");
    }
    if (!info) throw new Error("Missing normalized image dimensions.");
    signal.throwIfAborted();
    return { file: output, width: info.width, height: info.height, byteSize, checksumSha256: hash.digest("hex") };
  } catch (error) {
    if (output) await output.dispose().catch(() => logEvent("image_temporary_cleanup_failed"));
    throw error;
  } finally { await input.dispose().catch(() => logEvent("image_temporary_cleanup_failed")); }
}

// libvips can decode only the default frame of APNG. Reject its control chunk.
export async function validatePngChunks(filename: string) {
  const handle = await openFile(filename, "r");
  try {
    const size = (await handle.stat()).size;
    const header = Buffer.alloc(8);
    let offset = 8;
    let ended = false;
    let chunks = 0;
    while (offset + 12 <= size) {
      if (++chunks > 10000) throw new RecordError(422, "INVALID_IMAGE", "The PNG contains too many chunks.");
      await handle.read(header, 0, 8, offset);
      const length = header.readUInt32BE(0);
      const type = header.toString("ascii", 4, 8);
      if (type === "acTL") throw new RecordError(422, "ANIMATION_UNSUPPORTED", "Choose a still JPEG or PNG image.");
      offset += 12 + length;
      if (offset > size) break;
      if (type === "IEND") { ended = length === 0 && offset === size; break; }
    }
    if (!ended) throw new RecordError(422, "INVALID_IMAGE", "The PNG is truncated or corrupt.");
  } finally { await handle.close(); }
}
