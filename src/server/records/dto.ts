import "server-only";
import { safeAnalysisFailureCode } from "../../lib/account/analysis-policy";
import type { Prisma } from "../../generated/prisma/client";
import type { ImageRecord, AnalysisRecord } from "../../lib/account/types";
export const imageInclude = { _count: { select: { analyses: true } } } satisfies Prisma.ImageAssetInclude;
export const analysisInclude = { image: { include: imageInclude } } satisfies Prisma.AnalysisInclude;
type ImageRow = Prisma.ImageAssetGetPayload<{ include: typeof imageInclude }>;
export const imageDto = (row: ImageRow): ImageRecord => ({
  id: row.id, filename: `${row.id}.png`, mimeType: row.mimeType, byteSize: row.byteSize,
  width: row.width, height: row.height, createdAt: row.createdAt.toISOString(), analysisCount: row._count.analyses,
});
export const analysisDto = (row: Prisma.AnalysisGetPayload<{ include: typeof analysisInclude }>): AnalysisRecord => ({
  id: row.id, imageAssetId: row.imageAssetId, subjectRef: row.subjectRef, status: row.status,
  failureCode: row.status === "FAILED" ? safeAnalysisFailureCode(row.failureMessage) : null,
  grade: row.grade, confidence: row.confidence, probabilities: row.probabilities,
  createdAt: row.createdAt.toISOString(), image: imageDto(row.image),
});
