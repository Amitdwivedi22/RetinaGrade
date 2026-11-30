import "server-only";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { IMAGE_LIMITS } from "../../lib/upload/config";
import { MAX_EXPLANATION_BYTES, type InferenceResponse, type InferenceResult } from "./contract";
import { invalidInferenceResponse } from "./errors";

export const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

// Check the entire container; decoders can otherwise accept just an APNG's first frame.
function validateStillPng(bytes: Buffer) {
  if (!bytes.subarray(0, 8).equals(PNG_SIGNATURE)) throw invalidInferenceResponse();
  let offset = 8; let chunks = 0;
  while (offset + 12 <= bytes.length) {
    if (++chunks > 10000) throw invalidInferenceResponse();
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    offset += length + 12;
    if (offset > bytes.length || type === "acTL") throw invalidInferenceResponse();
    if (type === "IEND") {
      if (length !== 0 || offset !== bytes.length) throw invalidInferenceResponse();
      return;
    }
  }
  throw invalidInferenceResponse();
}

export async function validateExplanation(artifact: InferenceResponse["explanation"], signal: AbortSignal, remainingMs: number): Promise<InferenceResult["explanation"]> {
  if (artifact === null) return null;
  // Buffer's base64 decoder is permissive. Round-trip equality enforces canonical RFC 4648 encoding.
  const bytes = Buffer.from(artifact.data, "base64");
  if (!bytes.length || bytes.length > MAX_EXPLANATION_BYTES || bytes.toString("base64") !== artifact.data || createHash("sha256").update(bytes).digest("hex") !== artifact.sha256) throw invalidInferenceResponse();
  validateStillPng(bytes);
  const decoder = sharp(bytes, { failOn: "warning", limitInputPixels: IMAGE_LIMITS.maxPixels, unlimited: false }).timeout({ seconds: Math.max(1, Math.ceil(remainingMs / 1000)) });
  const abort = () => { decoder.destroy(); };
  signal.throwIfAborted();
  signal.addEventListener("abort", abort, { once: true });
  try {
    const metadata = await decoder.metadata();
    if (metadata.format !== "png" || metadata.width !== artifact.width || metadata.height !== artifact.height || (metadata.pages ?? 1) !== 1) throw invalidInferenceResponse();
    // stats forces full decoding without keeping a second full-size pixel buffer in JS.
    await decoder.stats();
    signal.throwIfAborted();
    return { mediaType: artifact.mediaType, method: artifact.method, sha256: artifact.sha256, width: artifact.width, height: artifact.height, bytes };
  } catch { throw invalidInferenceResponse(); }
  finally { signal.removeEventListener("abort", abort); decoder.destroy(); }
}
