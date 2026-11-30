export const ANALYSIS_STATUSES = ["queued", "processing", "completed", "failed"] as const;
export const GRADES = [0, 1, 2, 3, 4] as const;
export type AnalysisStatus = (typeof ANALYSIS_STATUSES)[number];
export type Grade = (typeof GRADES)[number];

type AnalysisBase = {
  readonly id: string;
  readonly subjectRef: string;
  readonly createdAt: string;
};

export type Analysis = AnalysisBase & (
  | { readonly status: "completed"; readonly grade: Grade }
  | { readonly status: Exclude<AnalysisStatus, "completed">; readonly grade: null }
);

export type ClassProbabilities = readonly [number, number, number, number, number];

export type AnalysisImageAsset = {
  readonly src: string;
  readonly alt: string;
  readonly width: number;
  readonly height: number;
};

export type ExplanationAsset = {
  readonly image: AnalysisImageAsset;
  readonly label: string;
  readonly provenance: string;
};

export type DemoResultFixture = {
  readonly probabilities: ClassProbabilities;
  readonly originalImage: AnalysisImageAsset | null;
  readonly explanation: ExplanationAsset | null;
  readonly fixtureVersion: string;
};

type AnalysisDetailBase = {
  readonly record: Analysis;
  readonly timestamp: string;
  readonly modelVersion: string | null;
  readonly fixtureVersion: string;
  readonly originalImage: AnalysisImageAsset | null;
};

export type AnalysisDetail = AnalysisDetailBase & (
  | { readonly state: "completed"; readonly probabilities: ClassProbabilities; readonly explanation: ExplanationAsset | null }
  | { readonly state: "pending" | "failed" | "unavailable"; readonly probabilities: null; readonly explanation: null; readonly message: string }
);

export type HistoryQuery = {
  q: string;
  status: AnalysisStatus | "all";
  grade: Grade | "all" | "ungraded";
  page: number;
};

export type PaginatedAnalyses = {
  items: readonly Analysis[];
  total: number;
  totalRecords: number;
  page: number;
  pageSize: number;
  pageCount: number;
};

export type DashboardSummary = {
  total: number;
  completed: number;
  inProgress: number;
  failed: number;
  gradeDistribution: readonly { grade: Grade; count: number }[];
  recent: readonly Analysis[];
};

export interface AnalysisAdapter {
  getDashboardSummary(): Promise<DashboardSummary>;
  listAnalyses(query: HistoryQuery): Promise<PaginatedAnalyses>;
  getAnalysis(id: string): Promise<Analysis | null>;
  getAnalysisDetail(id: string): Promise<AnalysisDetail | null>;
}
