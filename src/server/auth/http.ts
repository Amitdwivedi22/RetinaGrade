import "server-only";
import { getDatabase } from "../db/client";
import { getAuthConfig, type AuthConfig } from "./config";
import { AuthError } from "./errors";
import { AuthRateLimiter, getAuthLimiter } from "./rate-limit";
import { createAuthService } from "./service";
import { requestToken, sessionCookie } from "./sessions";
import { validateMutation } from "./csrf";
import { readJson } from "../http/json";
import { withApiRequest } from "../http/request";
import type { LogSink } from "../http/context";
import { logoutSchema } from "../validation/models";
import { userDto } from "./dto";
export { readJson } from "../http/json";
export { validateCsrf, validateMutation } from "./csrf";

type Dependencies = {
  database?: ReturnType<typeof getDatabase>;
  config?: () => AuthConfig;
  limiter?: AuthRateLimiter;
  now?: () => Date;
  log?: LogSink;
};

export function createAuthApi(dependencies: Dependencies = {}) {
  const config = dependencies.config ?? getAuthConfig;
  const limiter = dependencies.limiter ?? getAuthLimiter();
  const service = () => createAuthService(dependencies.database ?? getDatabase(), dependencies.now);
  type Operation = "register" | "login" | "logout" | "me" | "profile" | "changePassword" | "logoutAll";
  function handle(operation: Operation, request: Request) {
    return withApiRequest(`auth_${operation}`, async (headers) => {
      let settings: AuthConfig | undefined;
      try {
        settings = config();
        if (operation !== "me") validateMutation(request, settings);
        if (operation === "register" || operation === "login") limiter.consume(`${operation}:global`, operation === "register" ? 10 : 60);
        const token = requestToken(request, settings);
        const auth = service();
        if (operation === "me") {
          const session = await auth.session(token);
          if (!session) throw new AuthError(401, "UNAUTHENTICATED", "Sign in to continue.");
          return Response.json({ user: userDto(session.user) }, { headers });
        }
        if (operation === "profile" || operation === "changePassword" || operation === "logoutAll") {
          const session = await auth.session(token);
          if (!session) throw new AuthError(401, "UNAUTHENTICATED", "Your session has expired. Sign in again.");
          if (operation === "changePassword" || operation === "logoutAll") {
            limiter.account(operation, session.user.id);
            if (operation === "changePassword") limiter.consume("changePassword:global", 30);
          }
        }
        const input = await readJson(request);
        if (operation === "changePassword") {
          const result = await auth.changePassword(token, input);
          headers.set("Set-Cookie", sessionCookie(settings, result.token, result.expiresAt));
          return Response.json({ user: userDto(result.user) }, { headers });
        }
        if (operation === "logoutAll") {
          if (!logoutSchema.safeParse(input).success) throw new AuthError(400, "INVALID_INPUT", "Send an empty JSON object.");
          await auth.logoutAll(token, input);
          headers.set("Set-Cookie", sessionCookie(settings, null));
          return new Response(null, { status: 204, headers });
        }
        if (operation === "logout") {
          if (!logoutSchema.safeParse(input).success) throw new AuthError(400, "INVALID_INPUT", "Send an empty JSON object.");
          await auth.logout(token);
          headers.set("Set-Cookie", sessionCookie(settings, null));
          return new Response(null, { status: 204, headers });
        }
        if (operation === "profile") return Response.json({ user: userDto(await auth.updateProfile(token, input)) }, { headers });
        if (operation === "login" && input && typeof input === "object" && "email" in input && typeof input.email === "string") limiter.email(input.email.trim().toLowerCase().slice(0, 254));
        const result = operation === "register" ? await auth.register(input, token) : await auth.login(input, token);
        headers.set("Set-Cookie", sessionCookie(settings, result.token, result.expiresAt));
        return Response.json({ user: userDto(result.user) }, { status: operation === "register" ? 201 : 200, headers });
      } catch (error) {
        if (error instanceof AuthError && error.status === 401 && settings && operation !== "login") headers.set("Set-Cookie", sessionCookie(settings, null));
        throw error;
      }
    }, dependencies.log);
  }
  return {
    register: (request: Request) => handle("register", request),
    login: (request: Request) => handle("login", request),
    logout: (request: Request) => handle("logout", request),
    me: (request: Request) => handle("me", request),
    profile: (request: Request) => handle("profile", request),
    changePassword: (request: Request) => handle("changePassword", request),
    logoutAll: (request: Request) => handle("logoutAll", request),
  };
}

const api = createAuthApi();
export const authApi = api;
