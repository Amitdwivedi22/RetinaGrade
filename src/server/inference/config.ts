import "server-only";
import { z } from "zod";
import { InferenceError } from "./errors";

const settingsSchema = z.object({
  AI_SERVICE_URL: z.string().url(),
  AI_SERVICE_TOKEN: z.string().regex(/^[\x21-\x7e]{32,512}$/),
  AI_SERVICE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
  AI_SERVICE_MAX_RESPONSE_BYTES: z.coerce.number().int().min(1024).max(16 * 1024 * 1024).default(12 * 1024 * 1024),
});

// Lazy and independent of database/auth configuration. Never imported by client components.
export function getInferenceConfig(environment: Readonly<Record<string, string | undefined>> = process.env) {
  if (!environment.AI_SERVICE_URL || !environment.AI_SERVICE_TOKEN) {
    throw new InferenceError(503, "MODEL_NOT_CONFIGURED", "Model not configured. No inference request was sent.");
  }
  try {
    const values = settingsSchema.parse(environment);
    const url = new URL(values.AI_SERVICE_URL);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.href !== `${url.origin}/` || (environment.NODE_ENV === "production" && url.protocol !== "https:")) throw new Error("Invalid origin.");
    return {
      endpoint: new URL("/v1/infer", url.origin).href,
      token: values.AI_SERVICE_TOKEN,
      timeoutMs: values.AI_SERVICE_TIMEOUT_MS,
      maxResponseBytes: values.AI_SERVICE_MAX_RESPONSE_BYTES,
    };
  } catch {
    throw new InferenceError(503, "INFERENCE_CONFIGURATION_INVALID", "The inference service configuration is invalid.");
  }
}
