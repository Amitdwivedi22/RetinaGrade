import "server-only";
import { createHash } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { getInferenceConfig } from "./config";
import { INFERENCE_CONTRACT_VERSION, inferenceInputSchema, inferenceResponseSchema, type InferenceInput, type InferenceResult } from "./contract";
import { PNG_SIGNATURE, validateExplanation } from "./artifact";
import { InferenceError, inferenceUnavailable, invalidInferenceInput, invalidInferenceResponse } from "./errors";

// Test seams are dependencies, never runtime environment switches or public request options.
type Dependencies = { environment?: Readonly<Record<string, string | undefined>>; fetch?: typeof fetch };

function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) { work.catch(() => {}); reject(signal.reason); return; }
    signal.addEventListener("abort", abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

async function readResponse(response: Response, limit: number, signal: AbortSignal) {
  const length = response.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit)) throw invalidInferenceResponse();
  if (response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json" || !response.body) throw invalidInferenceResponse();
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const part = await abortable(reader.read(), signal);
      if (part.done) break;
      size += part.value.byteLength;
      if (size > limit) throw invalidInferenceResponse();
      chunks.push(part.value);
    }
    signal.throwIfAborted();
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size))) as unknown;
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    if (error instanceof InferenceError) throw error;
    throw invalidInferenceResponse();
  } finally { void reader.cancel().catch(() => {}); reader.releaseLock(); }
}

export function createInferenceClient(dependencies: Dependencies = {}) {
  return {
    // Trusted callers must resolve image ownership before opening the private object.
    async infer(input: InferenceInput, options: { signal?: AbortSignal } = {}): Promise<InferenceResult> {
      let response: Response | undefined; let upload: Transform | undefined;
      let uploadFailure: unknown;
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const callerAbort = () => controller.abort(new InferenceError(503, "INFERENCE_CANCELLED", "The inference request was cancelled."));
      try {
        const config = getInferenceConfig(dependencies.environment);
        const parsed = inferenceInputSchema.safeParse(input);
        if (!parsed.success) throw invalidInferenceInput();
        const values = parsed.data;
        if (options.signal?.aborted) callerAbort();
        options.signal?.addEventListener("abort", callerAbort, { once: true });
        controller.signal.throwIfAborted();
        const deadline = Date.now() + config.timeoutMs;
        timer = setTimeout(() => controller.abort(new InferenceError(504, "INFERENCE_TIMEOUT", "The inference request timed out.")), config.timeoutMs);
        let bytes = 0; let signature = Buffer.alloc(0); const hash = createHash("sha256");
        upload = new Transform({
          writableObjectMode: true,
          transform(chunk: Buffer, _encoding, next) {
            if (!(chunk instanceof Uint8Array)) { next(invalidInferenceInput()); return; }
            bytes += chunk.byteLength;
            if (bytes > values.image.byteSize) { next(invalidInferenceInput()); return; }
            const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            if (signature.length < 8) signature = Buffer.concat([signature, buffer.subarray(0, 8 - signature.length)]);
            hash.update(buffer); next(null, buffer);
          },
          flush(next) {
            next(bytes !== values.image.byteSize || !signature.equals(PNG_SIGNATURE) || hash.digest("hex") !== values.image.sha256 ? invalidInferenceInput() : null);
          },
        });
        const uploaded = pipeline(values.image.stream, upload, { signal: controller.signal }).catch((error: unknown) => {
          uploadFailure = error; controller.abort(error); throw error;
        });
        // Observe immediately: an input stream can fail before fetch starts consuming it.
        void uploaded.catch(() => {});
        const init: RequestInit & { duplex: "half" } = {
          method: "POST", redirect: "manual", cache: "no-store", credentials: "omit", signal: controller.signal, duplex: "half",
          headers: {
            Authorization: `Bearer ${config.token}`, Accept: "application/json", "Content-Type": "image/png", "Content-Length": String(values.image.byteSize),
            "X-Inference-Contract": INFERENCE_CONTRACT_VERSION, "X-Inference-Request-ID": values.requestId,
            "X-Model-Version": values.modelVersion, "X-Preprocessing-Version": values.preprocessingVersion,
            "X-Image-SHA256": values.image.sha256, "X-Image-Width": String(values.image.width), "X-Image-Height": String(values.image.height),
          },
          body: Readable.toWeb(upload) as ReadableStream<Uint8Array>,
        };
        response = await abortable((dependencies.fetch ?? fetch)(config.endpoint, init), controller.signal);
        if (response.status !== 200 || response.redirected) throw new InferenceError(502, "INFERENCE_UPSTREAM_ERROR", "The inference service could not complete the request.");
        const raw = await readResponse(response, config.maxResponseBytes, controller.signal);
        await abortable(uploaded, controller.signal);
        const result = inferenceResponseSchema.safeParse(raw);
        if (!result.success || result.data.requestId !== values.requestId || result.data.modelVersion !== values.modelVersion || result.data.preprocessingVersion !== values.preprocessingVersion) throw invalidInferenceResponse();
        if (Date.now() >= deadline) controller.abort(new InferenceError(504, "INFERENCE_TIMEOUT", "The inference request timed out."));
        controller.signal.throwIfAborted();
        const explanation = await abortable(validateExplanation(result.data.explanation, controller.signal, deadline - Date.now()), controller.signal);
        if (Date.now() >= deadline) controller.abort(new InferenceError(504, "INFERENCE_TIMEOUT", "The inference request timed out."));
        controller.signal.throwIfAborted();
        return { ...result.data, explanation };
      } catch (error) {
        if (controller.signal.aborted && controller.signal.reason instanceof InferenceError) throw controller.signal.reason;
        if (uploadFailure instanceof InferenceError) throw uploadFailure;
        if (error instanceof InferenceError) throw error;
        throw inferenceUnavailable();
      } finally {
        if (timer) clearTimeout(timer);
        options.signal?.removeEventListener("abort", callerAbort);
        controller.abort(); upload?.destroy();
        // infer takes ownership of the supplied stream, including early configuration/input failures.
        if (input?.image?.stream instanceof Readable) input.image.stream.destroy();
        if (response?.body && !response.body.locked) void response.body.cancel().catch(() => {});
      }
    },
  };
}
