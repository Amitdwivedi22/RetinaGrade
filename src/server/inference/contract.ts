import "server-only";
import { Readable } from "node:stream";
import { z } from "zod";
import { IMAGE_LIMITS } from "../../lib/upload/config";

export const INFERENCE_CONTRACT_VERSION = "retinagrade.inference.v1" as const;
export const MAX_EXPLANATION_BYTES = 8 * 1024 * 1024;
export const PROBABILITY_SUM_TOLERANCE = 1e-10;
const identifier = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:+-]{0,119}$/);
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const dimension = z.int().positive().max(IMAGE_LIMITS.maxDimension);
const probability = z.number().min(0).max(1);
export const inferenceProbabilitiesSchema = z.tuple([probability, probability, probability, probability, probability])
  .refine((values) => Math.abs(values.reduce((sum, value) => sum + value, 0) - 1) < PROBABILITY_SUM_TOLERANCE);

export function selectInferenceGrade(probabilities: readonly number[]): number {
  return probabilities.indexOf(Math.max(...probabilities));
}

export const inferenceInputSchema = z.strictObject({
  requestId: z.uuid(),
  modelVersion: identifier,
  preprocessingVersion: identifier,
  image: z.strictObject({
    stream: z.instanceof(Readable),
    byteSize: z.int().positive().max(IMAGE_LIMITS.maxStoredBytes),
    width: dimension, height: dimension, sha256,
  }).refine((value) => value.width * value.height <= IMAGE_LIMITS.maxPixels),
});

export const explanationSchema = z.strictObject({
  encoding: z.literal("base64"), mediaType: z.literal("image/png"), method: identifier,
  sha256, width: dimension, height: dimension,
  data: z.string().min(4).max(4 * Math.ceil(MAX_EXPLANATION_BYTES / 3)),
}).refine((value) => value.width * value.height <= IMAGE_LIMITS.maxPixels);

export const inferenceResponseSchema = z.strictObject({
  contractVersion: z.literal(INFERENCE_CONTRACT_VERSION), requestId: z.uuid(),
  grade: z.int().min(0).max(4), probabilities: inferenceProbabilitiesSchema,
  probabilityCalibration: z.literal("uncalibrated"),
  modelVersion: identifier, preprocessingVersion: identifier,
  inferenceDurationMs: z.number().nonnegative(),
  explanation: explanationSchema.nullable(),
}).refine((value) => value.grade === selectInferenceGrade(value.probabilities));

export type InferenceInput = z.infer<typeof inferenceInputSchema>;
export type InferenceResponse = z.infer<typeof inferenceResponseSchema>;
export type InferenceResult = Omit<InferenceResponse, "explanation"> & {
  explanation: (Omit<NonNullable<InferenceResponse["explanation"]>, "data" | "encoding"> & { bytes: Buffer }) | null;
};
