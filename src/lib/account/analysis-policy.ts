// Browser-safe policy and failure vocabulary; no database or server imports.
export const ANALYSIS_FAILURE_CODES = ["INPUT_UNAVAILABLE", "MODEL_UNAVAILABLE", "INFERENCE_FAILED", "INTERRUPTED"] as const;
export type AnalysisFailureCode = (typeof ANALYSIS_FAILURE_CODES)[number];
export const isAnalysisActive = (status: string) => status === "QUEUED" || status === "PROCESSING";
export const isAnalysisRetryEligible = (status: string) => status === "FAILED";
export function safeAnalysisFailureCode(value: unknown): AnalysisFailureCode | null {
  return ANALYSIS_FAILURE_CODES.find((code) => code === value) ?? null;
}
export function analysisFailureMessage(value: unknown): string {
  const messages: Record<AnalysisFailureCode, string> = {
    INPUT_UNAVAILABLE: "The source image was unavailable.",
    MODEL_UNAVAILABLE: "The model was unavailable.",
    INFERENCE_FAILED: "The analysis could not be completed.",
    INTERRUPTED: "The analysis was interrupted.",
  };
  const code = safeAnalysisFailureCode(value);
  return code ? messages[code] : "Failure details are unavailable.";
}
export function analysisStatusDescription(status: string): string {
  if (status === "AWAITING_MODEL") return "Awaiting a configured model. Saving this record does not run or queue inference.";
  if (isAnalysisActive(status)) return "This is the stored record status. No queue or worker is connected in this version; it does not confirm active execution.";
  if (status === "COMPLETED") return "This record has a completed status. Predictions remain unavailable in this disconnected workspace.";
  return "Model not connected. No prediction is available.";
}
