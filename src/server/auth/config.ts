import "server-only";
import { z } from "zod";
import { AuthError } from "./errors";

export const SESSION_SECONDS = 8 * 60 * 60;

export function getAuthConfig(environment: Readonly<Record<string, string | undefined>> = process.env) {
  const parsed = z.string().url().safeParse(environment.APP_ORIGIN);
  if (!parsed.success) throw new AuthError(503, "AUTH_UNAVAILABLE", "Authentication is temporarily unavailable.");
  const url = new URL(parsed.data);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== "/" || (environment.NODE_ENV === "production" && url.protocol !== "https:")) {
    throw new AuthError(503, "AUTH_UNAVAILABLE", "Authentication is temporarily unavailable.");
  }
  const secure = url.protocol === "https:";
  return { origin: url.origin, secure, cookieName: secure ? "__Host-retinagrade_session" : "retinagrade_session" };
}

export type AuthConfig = ReturnType<typeof getAuthConfig>;
