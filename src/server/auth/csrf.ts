import "server-only";
import type { AuthConfig } from "./config";
import { AuthError } from "./errors";

export function validateCsrf(request: Request, config: AuthConfig) {
  const site = request.headers.get("sec-fetch-site");
  if (request.headers.get("origin") !== config.origin || request.headers.get("x-csrf-protection") !== "1" || (site !== null && site !== "same-origin" && site !== "none")) {
    throw new AuthError(403, "REQUEST_FORBIDDEN", "This request is not allowed.");
  }
}

export function validateMutation(request: Request, config: AuthConfig) {
  validateCsrf(request, config);
  if (!/^application\/json(?:\s*;|\s*$)/i.test(request.headers.get("content-type") ?? "")) throw new AuthError(415, "JSON_REQUIRED", "Send a JSON request.");
}

