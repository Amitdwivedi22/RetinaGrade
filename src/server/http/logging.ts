import "server-only";
import { requestContext, type LogEvent } from "./context";

// Capture before installing deferred stream callbacks so correlation survives
// events emitted outside the original AsyncLocalStorage execution context.
export function captureLogger() {
  const context = requestContext.getStore();
  return (event: LogEvent, status?: number, severity: "error" | "warn" = "error") => {
    const entry = {
      timestamp: new Date().toISOString(), severity, event,
      ...(context ? { operation: context.operation, requestId: context.requestId } : {}),
      ...(status === undefined ? {} : { status }),
    };
    // Observability must not turn a completed operation into a failed request.
    try { if (context?.log) context.log(entry); else console.error(JSON.stringify(entry)); } catch { /* sink unavailable */ }
  };
}

export const logEvent = (event: LogEvent, status?: number, severity?: "error" | "warn") => captureLogger()(event, status, severity);
