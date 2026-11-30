import "server-only";
import { getBackendConfig } from "../../config/backend";
import { ApiError } from "./http/errors";

// Configuration failures are service failures, never request-validation errors.
// CLI tools retain access to the pure parser and its actionable diagnostics.
export function getServerConfig() {
  try { return getBackendConfig(); }
  catch { throw new ApiError(503, "BACKEND_UNAVAILABLE", "The backend is temporarily unavailable."); }
}
