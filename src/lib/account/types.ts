import type { AnalysisFailureCode } from "./analysis-policy";

export type ImageRecord = {
  id: string; filename: string; mimeType: string; byteSize: number;
  width: number; height: number; createdAt: string; analysisCount: number;
};
export type AnalysisRecord = {
  id: string; imageAssetId: string; subjectRef: string | null; createdAt: string;
  status: AccountStatus; failureCode: AnalysisFailureCode | null;
  grade: number | null; confidence: number | null; probabilities: unknown | null;
  image: ImageRecord;
};
export type RecordPage<T> = { items: T[]; page: number; pageSize: number; total: number };
export const ACCOUNT_STATUSES = ["AWAITING_MODEL", "QUEUED", "PROCESSING", "COMPLETED", "FAILED"] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];
export const ACCOUNT_STATUS_LABELS: Record<AccountStatus, string> = { AWAITING_MODEL: "Awaiting model", QUEUED: "Queued", PROCESSING: "Processing", COMPLETED: "Completed", FAILED: "Failed" };
export type AnalysisPage = RecordPage<AnalysisRecord> & { totalRecords: number; pageCount: number };
export const ACCOUNT_SORTS = ["newest", "oldest"] as const;
export type AccountSort = (typeof ACCOUNT_SORTS)[number];
export type AccountHistoryQuery = { q: string; status: AccountStatus | "all"; sort: AccountSort; page: number };
export type AccountDashboardSummary = { pendingCount: number; predictionCount: number; gradeCounts: number[]; imageCount: number; analysisCount: number; statusCounts: Record<AccountStatus, number>; recentAnalyses: AnalysisRecord[] };
export type ModelInformation = { connected: false; message: "Model not connected"; version: null; predictionsAvailable: false; heatmapsAvailable: false };
