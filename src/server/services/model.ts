import "server-only";
import { RecordError } from "../records/errors";
import type { ModelInformation } from "../../lib/account/types";
export function getModelInformation(): ModelInformation {
  return { connected: false, message: "Model not connected", version: null, predictionsAvailable: false, heatmapsAvailable: false };
}

// Metadata registration is not an execution service. No environment toggle or success stub enables retries.
export function requireAnalysisExecution(): never {
  throw new RecordError(503, "MODEL_NOT_CONFIGURED", "Model not configured. The record is unchanged and no inference has been queued.");
}
