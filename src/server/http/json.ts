import "server-only";
import { ApiError } from "./errors";

export async function readJson(request: Request): Promise<unknown> {
  const limit = 16 * 1024;
  if (Number(request.headers.get("content-length")) > limit) throw new ApiError(413, "BODY_TOO_LARGE", "This request is too large.");
  if (!request.body) throw new ApiError(400, "INVALID_JSON", "Send a valid JSON request.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); throw new ApiError(413, "BODY_TOO_LARGE", "This request is too large."); }
      chunks.push(value);
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))) as unknown;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, "INVALID_JSON", "Send a valid JSON request.");
  } finally { reader.releaseLock(); }
}
