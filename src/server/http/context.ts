import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

export type ApiOperation = `auth_${"register" | "login" | "logout" | "me" | "profile" | "changePassword" | "logoutAll"}`
  | `records_${"imageUpload" | "imageList" | "imageGet" | "imageFile" | "imageDelete" | "analysisCreate" | "analysisList" | "analysisGet" | "analysisDelete" | "analysisRetry" | "analysisReport" | "dashboardSummary" | "model"}` | "health";
export type LogEvent = `${ApiOperation}_${"failed" | "unavailable"}` | "image_stream_failed" | "image_temporary_cleanup_failed" | "image_upload_compensation_failed" | "image_deletion_pending" | "auth_session_read_failed";
export type ApiLogEntry = {
  timestamp: string; severity: "error" | "warn"; event: LogEvent;
  operation?: ApiOperation; requestId?: string; status?: number;
};
export type LogSink = (entry: ApiLogEntry) => void;
export const requestContext = new AsyncLocalStorage<{ requestId: string; operation: ApiOperation; log?: LogSink }>();
