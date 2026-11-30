import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { SESSION_SECONDS, type AuthConfig } from "./config";

export function validToken(token: string | null | undefined): token is string {
  return typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token) && Buffer.from(token, "base64url").toString("base64url") === token;
}
export const newSessionToken = () => randomBytes(32).toString("base64url");
export const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

export function requestToken(request: Request, config: AuthConfig) {
  const cookie = request.headers.get("cookie") ?? "";
  if (cookie.length > 8192) return null;
  const values = cookie.split(";").map((value) => value.trim()).filter((value) => value.startsWith(`${config.cookieName}=`));
  const token = values.length === 1 ? values[0].slice(config.cookieName.length + 1) : null;
  return validToken(token) ? token : null;
}

export function sessionCookie(config: AuthConfig, token: string | null, expiresAt?: Date) {
  return `${config.cookieName}=${token ?? ""}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? SESSION_SECONDS : 0}; Expires=${(token ? expiresAt! : new Date(0)).toUTCString()}${config.secure ? "; Secure" : ""}`;
}
