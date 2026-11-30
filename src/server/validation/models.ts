import "server-only";
import { z } from "zod";
import { GRADES } from "../../lib/analyses/types";
import { ACCOUNT_STATUSES, ACCOUNT_SORTS } from "../../lib/account/types";
import { IMAGE_LIMITS } from "../../lib/upload/config";

export const idSchema = z.string().trim().min(1).max(128);
export const idParamsSchema = z.strictObject({ id: idSchema });
export const logoutSchema = z.strictObject({});
export const analysisStatusSchema = z.enum(ACCOUNT_STATUSES);
export const userProfileSchema = z.strictObject({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  displayName: z.string().trim().min(1).max(80),
  organization: z.string().trim().max(120).optional(),
});
export const sessionMetadataSchema = z.strictObject({
  tokenHash: z.string().regex(/^[a-f0-9]{64}$/),
  expiresAt: z.date(),
});
export const imageMetadataSchema = z.strictObject({
  originalName: z.string().min(1).max(255),
  mimeType: z.enum(["image/jpeg", "image/png"]),
  byteSize: z.int().positive().max(IMAGE_LIMITS.maxStoredBytes),
  width: z.int().positive().max(IMAGE_LIMITS.maxDimension),
  height: z.int().positive().max(IMAGE_LIMITS.maxDimension),
}).refine((value) => value.width * value.height <= IMAGE_LIMITS.maxPixels, "Too many pixels.");
export const createAnalysisSchema = z.strictObject({
  imageAssetId: idSchema,
  subjectRef: z.string().trim().max(80).transform((value) => value || null).optional(),
  clientRequestId: z.uuid().optional(),
});

export const paginationSchema = z.strictObject({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export const retryAnalysisSchema = z.strictObject({});
export const analysisFiltersSchema = z.strictObject({
  imageAssetId: idSchema.optional(),
  q: z.string().trim().max(128).default(""),
  status: z.enum(["all", ...ACCOUNT_STATUSES]).default("all"),
  sort: z.enum(ACCOUNT_SORTS).default("newest"),
});

export const analysisQuerySchema = paginationSchema.extend(analysisFiltersSchema.shape);

const probability = z.number().min(0).max(1);
export const predictionSchema = z.strictObject({
  grade: z.number().int().refine((grade) => GRADES.some((value) => value === grade)).nullable(),
  confidence: probability.nullable(),
  probabilities: z.tuple([probability, probability, probability, probability, probability])
    .refine((values) => Math.abs(values.reduce((sum, value) => sum + value, 0) - 1) < 1e-10, "Probabilities must sum to one.")
    .nullable(),
  modelVersion: z.string().trim().min(1).max(120).nullable(),
});
