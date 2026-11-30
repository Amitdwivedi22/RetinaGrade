import "server-only";
import { randomUUID } from "node:crypto";
import { ZodError } from "zod";
import type { ApiErrorBody } from "../../lib/api/errors";
import { ApiError } from "./errors";
import { requestContext, type ApiOperation, type LogSink } from "./context";
import { logEvent } from "./logging";

type Family = "auth" | "records" | "health";

export function apiErrorResponse(error: unknown, headers: Headers, family: Family): Response {
  const context = requestContext.getStore();
  // Never retain stream framing headers on a JSON error response.
  for (const header of ["Content-Type", "Content-Length", "Content-Disposition"]) headers.delete(header);
  if (family === "health") {
    logEvent("health_unavailable", 503);
    return Response.json({ status: "error", database: "unavailable" }, { status: 503, headers });
  }
  let status: number;
  let body: ApiErrorBody["error"];
  if (error instanceof ZodError) {
    status = 400;
    body = { code: "INVALID_INPUT", message: family === "auth" ? "Check the form and try again." : "Check the request values and try again." };
    if (family === "auth") {
      const fields: Record<string, string> = {};
      for (const issue of error.issues) {
        const field = String(issue.path[0] ?? "");
        if (["email", "displayName", "password", "organization", "currentPassword", "newPassword"].includes(field) && !fields[field]) fields[field] = issue.message;
      }
      body.fieldErrors = fields;
    }
  } else if (error instanceof ApiError) {
    status = error.status;
    body = { code: error.code, message: error.message };
    if (error.retryAfter || status === 429) headers.set("Retry-After", String(error.retryAfter ?? 5));
    if (status >= 500 && context) logEvent(`${context.operation}_unavailable`, status);
  } else {
    status = 503;
    body = { code: family === "auth" ? "AUTH_UNAVAILABLE" : "RECORDS_UNAVAILABLE", message: "Unable to complete this request. Please try again later." };
    if (context) logEvent(family === "auth" ? `${context.operation}_failed` : `${context.operation}_unavailable`, status);
  }
  return Response.json({ error: { ...body, requestId: context?.requestId } } satisfies ApiErrorBody, { status, headers });
}

export function withApiRequest(operation: ApiOperation, run: (headers: Headers) => Promise<Response>, log?: LogSink): Promise<Response> {
  // Deliberately ignore client-supplied correlation IDs.
  const requestId = randomUUID();
  const family: Family = operation === "health" ? "health" : operation.startsWith("auth_") ? "auth" : "records";
  return requestContext.run({ requestId, operation, log }, async () => {
    const headers = new Headers({
      "X-Request-ID": requestId, "Cache-Control": family === "health" ? "no-store" : "private, no-store",
      "Vary": "Cookie", "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin",
    });
    try {
      const response = await run(headers);
      // Enforce the boundary even for empty bodies and streamed responses.
      for (const name of ["X-Request-ID", "Cache-Control", "Vary", "X-Content-Type-Options", "Cross-Origin-Resource-Policy"]) response.headers.set(name, headers.get(name)!);
      return response;
    } catch (error) { return apiErrorResponse(error, headers, family); }
  });
}
